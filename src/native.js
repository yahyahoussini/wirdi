// The bridge to the phone. Three back ends share one interface:
//  - the store shell (Android and iPhone), in src/shell/capacitor.js;
//  - the Android shell of Wirdi 1.x (window.WirdiNative), kept compatible;
//  - a browser, used for the preview and the installable web version.
import { shell as store } from '#shell';

const legacy = typeof window !== 'undefined' && window.WirdiNative ? window.WirdiNative : null;
const STORE_KEY = 'wirdi-state';

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

const has = (name) => !!legacy && typeof legacy[name] === 'function';

// Inside another page (a preview frame) the browser refuses downloads and often the position.
const framed = safe(() => typeof window !== 'undefined' && window.self !== window.top, true);

/** False when the page that embeds this one has switched a browser feature off. */
function allowed(feature) {
  if (typeof document === 'undefined') return false;
  const policy = document.permissionsPolicy || document.featurePolicy;
  if (!policy || typeof policy.allowsFeature !== 'function') return true;
  return safe(() => policy.allowsFeature(feature), true);
}

/** The Wirdi 1.x shell and the browser. */
const base = {
  onPhone: !!legacy,
  platform: legacy ? 'android' : 'web',
  kind: legacy ? 'legacy' : 'web',

  /** Anything that has to finish before the first screen is drawn. */
  ready() {
    return Promise.resolve();
  },

  loadState() {
    return legacy ? safe(() => legacy.loadState(), '') : safe(() => localStorage.getItem(STORE_KEY), '') || '';
  },
  saveState(json) {
    return safe(legacy ? () => legacy.saveState(json) : () => (localStorage.setItem(STORE_KEY, json), true), false);
  },
  /** How far ahead reminders are planned, and how many the phone can hold (0 = no limit). */
  horizon() {
    return { days: 60, limit: 0 };
  },
  /** Hands the planned reminders to the phone. In a browser they are only kept for inspection. */
  scheduleAll(json) {
    if (legacy) safe(() => legacy.scheduleAll(json));
    else if (typeof window !== 'undefined') window.__wirdiSchedule = json;
  },
  takePending() {
    return legacy ? safe(() => legacy.takePending(), '') : '';
  },
  info() {
    if (legacy) return safe(() => JSON.parse(legacy.info()), {});
    return {
      sdk: 0,
      notifications: false,
      exact: true,
      night: safe(() => window.matchMedia('(prefers-color-scheme: dark)').matches, false),
      version: 'web',
    };
  },
  requestNotifications() {
    if (legacy) safe(() => legacy.requestNotifications());
  },
  openNotificationSettings() {
    if (legacy) safe(() => legacy.openNotificationSettings());
  },
  openAppSettings() {
    if (legacy) safe(() => legacy.openAppSettings());
  },
  openAlarmSettings() {
    if (legacy) safe(() => legacy.openAlarmSettings());
  },
  testNotification(seconds) {
    if (legacy) safe(() => legacy.testNotification(seconds));
  },
  tick() {
    if (legacy) safe(() => legacy.tick());
  },
  buzz(ms) {
    if (legacy) safe(() => legacy.buzz(ms));
  },
  setChrome(color, lightBackground) {
    if (legacy) safe(() => legacy.setChrome(color, lightBackground));
  },
  keepAwake(on) {
    if (legacy) safe(() => legacy.keepAwake(!!on));
  },
  launchRoute() {
    return legacy ? safe(() => legacy.launchRoute(), '') : '';
  },

  /** True when this build can write and read a backup file. */
  canSaveFiles() {
    return !!legacy || !framed;
  },
  /** True when links to other sites open through the shell instead of an ordinary link. */
  opensLinksItself() {
    return has('openUrl');
  },
  exportBackup(text, filename) {
    if (legacy) {
      safe(() => legacy.exportBackup(text, filename));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = filename;
    a.click();
  },
  /** Asks for a backup file. The 1.x shell answers through the "imported" event; elsewhere the file is read here. */
  importBackup(onText) {
    if (legacy) {
      safe(() => legacy.importBackup());
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (file) file.text().then(onText, () => onText(''));
    };
    input.click();
  },

  /** True when this build can ask the phone where it is. */
  canLocate() {
    return has('getPosition') || (typeof navigator !== 'undefined' && !!navigator.geolocation && allowed('geolocation'));
  },
  /**
   * One position fix: resolves {lat, lon, accuracy}, rejects with 'denied', 'unavailable' or 'timeout'.
   * Approximate accuracy is enough: a few kilometres move a prayer time by seconds.
   * `quiet` asks the phone not to show its permission question (the store shell honours it).
   */
  // eslint-disable-next-line no-unused-vars
  getPosition({ quiet = false } = {}) {
    return new Promise((resolve, reject) => {
      if (has('getPosition')) {
        // The 1.x shell answers through window.__wirdi.onNative('position', json).
        native._positionWaiters.push({ resolve, reject });
        safe(() => legacy.getPosition());
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        reject('unavailable');
        return;
      }
      // Some frames ignore the request without answering, so the wait has its own end.
      const giveUp = setTimeout(() => reject('timeout'), 20000);
      safe(() => navigator.geolocation.getCurrentPosition(
        (p) => {
          clearTimeout(giveUp);
          resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy });
        },
        (e) => {
          clearTimeout(giveUp);
          reject(e && e.code === 1 ? 'denied' : e && e.code === 3 ? 'timeout' : 'unavailable');
        },
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 },
      ));
    });
  },
  _positionWaiters: [],
  /** Called by the 1.x shell with a position, or with an error word. */
  deliverPosition(payload) {
    const waiters = native._positionWaiters.splice(0);
    let pos = null;
    try {
      pos = typeof payload === 'string' ? JSON.parse(payload) : payload;
    } catch {}
    for (const w of waiters) {
      if (pos && typeof pos.lat === 'number' && typeof pos.lon === 'number') w.resolve(pos);
      else w.reject(typeof payload === 'string' && payload.length < 20 ? payload : 'unavailable');
    }
  },

  /**
   * Compass heading in degrees from north, pushed to `onHeading` while subscribed.
   * Returns a function that stops it, or null when the device gives no heading.
   */
  watchHeading(onHeading) {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return null;
    const handler = (e) => {
      let heading = null;
      if (typeof e.webkitCompassHeading === 'number') heading = e.webkitCompassHeading;
      else if (e.absolute && typeof e.alpha === 'number') heading = 360 - e.alpha;
      if (heading !== null && !Number.isNaN(heading)) onHeading(((heading % 360) + 360) % 360);
    };
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    const start = () => window.addEventListener(type, handler, true);
    const ask = window.DeviceOrientationEvent.requestPermission;
    if (typeof ask === 'function') ask.call(window.DeviceOrientationEvent).then((r) => r === 'granted' && start(), () => {});
    else start();
    return () => window.removeEventListener(type, handler, true);
  },

  openUrl(url) {
    if (has('openUrl')) safe(() => legacy.openUrl(url));
    else if (typeof window !== 'undefined') safe(() => window.open(url, '_blank', 'noopener'));
  },
};

// The store shell answers what it knows; the rest (compass, choosing a backup file) works as in a browser.
export const native = store ? { ...base, ...store } : base;
