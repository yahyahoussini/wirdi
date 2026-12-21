// The store shell (Android and iPhone), built on Capacitor. It gives the app what a browser cannot:
// reminders that ring while the app is closed, the phone's position, vibration, a file to share.
// Everything here answers the same bridge as src/native.js, so the screens do not know which shell runs.
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Geolocation } from '@capacitor/geolocation';
import { Preferences } from '@capacitor/preferences';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { NativeSettings, AndroidSettings, IOSSettings } from 'capacitor-native-settings';

const STORE_KEY = 'wirdi-state';
const ICON = 'ic_stat';
const ICON_COLOR = '#1B3FA0';
const quiet = (promise) => Promise.resolve(promise).catch(() => {});
const emit = (event, payload) => {
  if (typeof window !== 'undefined' && window.__wirdi) window.__wirdi.onNative(event, payload);
};

/** A stable whole number below 2^31 for a text: the phone names each reminder by a number. */
export function numberFor(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 1) || 1;
}

/**
 * What to cancel and what to schedule so that the phone holds exactly `wanted`.
 * `pending` is what the phone holds now: [{id, sig}]. Untouched reminders are left alone.
 */
export function reconcile(wanted, pending) {
  const have = new Map(pending.map((p) => [p.id, p.sig]));
  const want = new Map(wanted.map((w) => [w.id, w]));
  const cancel = pending.filter((p) => !want.has(p.id) || want.get(p.id).sig !== p.sig).map((p) => p.id);
  const add = wanted.filter((w) => have.get(w.id) !== w.sig);
  return { cancel, add };
}

/** Turns the app's plan into the phone's reminders, each with a number and a fingerprint. */
export function toReminders(planned) {
  const used = new Set();
  return planned.items.map((item) => {
    let id = numberFor(`${item.id}|${item.t}`);
    while (used.has(id)) id = (id % 2147483646) + 1;
    used.add(id);
    // The long text is in the fingerprint too (as a short number), so a changed page is sent again.
    const sig = `${item.t}|${item.ch}|${item.title}|${item.body}|${item.act ? item.act.label : ''}|${item.big ? numberFor(item.big) : ''}`;
    return { id, sig, item };
  });
}

function make() {
  const platform = Capacitor.getPlatform();
  const info = {
    sdk: 0,
    notifications: false,
    exact: true,
    night: false,
    version: '',
  };
  const dark = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let pendingActs = [];
  let pendingRoute = '';
  let mirrorTimer = 0;
  let queue = Promise.resolve();
  let channelsMade = '';

  async function refreshInfo() {
    const before = JSON.stringify(info);
    try {
      info.notifications = (await LocalNotifications.checkPermissions()).display === 'granted';
    } catch {}
    try {
      info.exact = platform !== 'android' || (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
    } catch {
      info.exact = true;
    }
    info.night = !!(dark && dark.matches);
    return JSON.stringify(info) !== before;
  }

  async function makeChannels(names) {
    if (platform !== 'android') return;
    const mark = JSON.stringify(names);
    if (mark === channelsMade) return;
    await quiet(LocalNotifications.createChannel({ id: 'wirdi-prayer', name: names.prayer, importance: 4, visibility: 1, vibration: true, lights: true }));
    await quiet(LocalNotifications.createChannel({ id: 'wirdi-wird', name: names.wird, importance: 3, visibility: 1, vibration: true }));
    channelsMade = mark;
  }

  async function applyPlan(planned) {
    const reminders = toReminders(planned);
    await makeChannels(planned.channels || { prayer: 'Prayer times', wird: 'Daily wird' });
    const types = new Map();
    for (const { item } of reminders) if (item.act) types.set(`wirdi.${item.act.type}`, item.act.label);
    if (types.size) {
      await quiet(LocalNotifications.registerActionTypes({ types: [...types].map(([id, title]) => ({ id, actions: [{ id: 'done', title }] })) }));
    }
    let held = [];
    try {
      held = (await LocalNotifications.getPending()).notifications.map((n) => ({ id: n.id, sig: n.extra && n.extra.sig }));
    } catch {}
    const { cancel, add } = reconcile(reminders, held);
    if (cancel.length) await quiet(LocalNotifications.cancel({ notifications: cancel.map((id) => ({ id })) }));
    if (!add.length || !info.notifications) return;
    const notifications = add.map(({ id, sig, item }) => ({
      id,
      title: item.title,
      // An iPhone has no separate opened-out text: it shows the whole body when the reminder is opened.
      body: platform === 'ios' && item.big ? item.big : item.body,
      largeBody: item.big || undefined,
      summaryText: item.big ? item.title : undefined,
      channelId: `wirdi-${item.ch === 'prayer' ? 'prayer' : 'wird'}`,
      smallIcon: ICON,
      iconColor: ICON_COLOR,
      schedule: { at: new Date(item.t), allowWhileIdle: true },
      // Without this the phone would open its "Alarms and reminders" screen by itself.
      isExactNotification: info.exact,
      actionTypeId: item.act ? `wirdi.${item.act.type}` : undefined,
      extra: { sig, route: item.route || 'today', act: item.act || null },
    }));
    // In small batches: one very large call can be slow to cross to the phone's side.
    for (let i = 0; i < notifications.length; i += 40) {
      await quiet(LocalNotifications.schedule({ notifications: notifications.slice(i, i + 40) }));
    }
  }

  const api = {
    onPhone: true,
    platform,
    kind: 'capacitor',

    /** Runs once before the first screen: brings back saved data, reads permissions, listens to the phone. */
    async ready() {
      try {
        if (!localStorage.getItem(STORE_KEY)) {
          const kept = await Preferences.get({ key: STORE_KEY });
          if (kept && kept.value) localStorage.setItem(STORE_KEY, kept.value);
        }
      } catch {}
      try {
        info.version = (await App.getInfo()).version || '';
      } catch {}
      await refreshInfo();
      if (dark && dark.addEventListener) dark.addEventListener('change', () => refreshInfo().then((changed) => changed && emit('permission')));
      quiet(App.addListener('resume', () => refreshInfo().then(() => emit('resume'))));
      quiet(App.addListener('pause', () => emit('pause')));
      quiet(App.addListener('backButton', () => {
        if (!(window.__wirdi && window.__wirdi.back())) quiet(App.minimizeApp());
      }));
      quiet(LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
        const extra = (event && event.notification && event.notification.extra) || {};
        if (event.actionId === 'done' && extra.act) {
          pendingActs.push(JSON.stringify(extra.act));
          emit('pending');
        } else {
          pendingRoute = extra.route || 'today';
          emit('route');
        }
      }));
    },

    loadState() {
      try {
        return localStorage.getItem(STORE_KEY) || '';
      } catch {
        return '';
      }
    },
    saveState(json) {
      let ok = true;
      try {
        localStorage.setItem(STORE_KEY, json);
      } catch {
        ok = false;
      }
      // A second copy in the phone's own storage, written a moment later.
      clearTimeout(mirrorTimer);
      mirrorTimer = setTimeout(() => quiet(Preferences.set({ key: STORE_KEY, value: json })), 1500);
      return ok;
    },

    /** Two weeks of reminders are kept on the phone; opening the app renews them. */
    horizon() {
      return { days: 14, limit: platform === 'ios' ? 60 : 0 };
    },
    scheduleAll(json) {
      let planned;
      try {
        planned = JSON.parse(json);
      } catch {
        return;
      }
      // One at a time, and only the newest plan matters.
      api._latest = planned;
      queue = queue.then(() => {
        if (api._latest !== planned) return undefined;
        return applyPlan(planned).catch(() => {});
      });
    },
    takePending() {
      const lines = pendingActs.join('\n');
      pendingActs = [];
      return lines;
    },
    info() {
      return { ...info };
    },
    requestNotifications() {
      quiet((async () => {
        const before = await LocalNotifications.checkPermissions();
        if (before.display === 'denied') await api.openNotificationSettings();
        else await LocalNotifications.requestPermissions();
        if (await refreshInfo()) emit('permission');
      })());
    },
    openNotificationSettings() {
      return quiet(NativeSettings.open({ optionAndroid: AndroidSettings.AppNotification, optionIOS: IOSSettings.App }));
    },
    openAppSettings() {
      return quiet(NativeSettings.open({ optionAndroid: AndroidSettings.ApplicationDetails, optionIOS: IOSSettings.App }));
    },
    openAlarmSettings() {
      quiet(LocalNotifications.changeExactNotificationSetting().then(() => refreshInfo()).then((changed) => changed && emit('permission')));
    },
    testNotification(seconds) {
      quiet((async () => {
        await makeChannels({ prayer: 'Prayer times', wird: 'Daily wird' });
        await LocalNotifications.schedule({
          notifications: [{
            id: 7,
            title: 'Wirdi',
            body: api._testText || 'This is how a reminder will look.',
            channelId: 'wirdi-wird',
            smallIcon: ICON,
            iconColor: ICON_COLOR,
            schedule: { at: new Date(Date.now() + seconds * 1000), allowWhileIdle: true },
            isExactNotification: info.exact,
            extra: { sig: 'test', route: 'today', act: null },
          }],
        });
      })());
    },
    tick() {
      quiet(Haptics.impact({ style: ImpactStyle.Light }));
    },
    buzz(ms) {
      quiet(Haptics.vibrate({ duration: ms }));
    },
    /** `lightBackground` true means a light screen, so the phone's bar icons are drawn dark. */
    setChrome(color, lightBackground) {
      quiet(SystemBars.setStyle({ style: lightBackground ? SystemBarsStyle.Light : SystemBarsStyle.Dark }));
    },
    keepAwake(on) {
      quiet(on ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
    },
    launchRoute() {
      const route = pendingRoute;
      pendingRoute = '';
      return route;
    },

    canSaveFiles() {
      return true;
    },
    opensLinksItself() {
      return false;
    },
    /** Writes the backup to a temporary file and opens the phone's share sheet, so the person chooses where it goes. */
    exportBackup(text, filename) {
      quiet((async () => {
        try {
          const file = await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
          await Share.share({ title: filename, files: [file.uri] });
          emit('exported', 'ok');
        } catch (e) {
          if (!/cancel/i.test(String((e && e.message) || e))) emit('exported', 'failed');
        }
      })());
    },

    canLocate() {
      return true;
    },
    /**
     * One approximate position fix. With `quiet` the phone never shows its permission question:
     * used when the app only checks, on opening, whether the place has changed.
     */
    async getPosition({ quiet: silent = false } = {}) {
      let state;
      try {
        state = await Geolocation.checkPermissions();
      } catch {
        throw 'unavailable';
      }
      const granted = (s) => s && (s.coarseLocation === 'granted' || s.location === 'granted');
      if (!granted(state)) {
        if (silent) throw 'denied';
        let asked = null;
        try {
          asked = await Geolocation.requestPermissions({ permissions: ['coarseLocation'] });
        } catch {}
        if (!granted(asked)) throw 'denied';
      }
      try {
        const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 });
        return { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy };
      } catch (e) {
        throw /time/i.test(String((e && e.message) || e)) ? 'timeout' : 'unavailable';
      }
    },
  };
  return api;
}

export const shell = typeof window !== 'undefined' && Capacitor.isNativePlatform() ? make() : null;
