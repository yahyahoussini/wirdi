// The bridge to the phone. Three back ends share one interface:
//  - the Android shell of Wirdi 1.x (window.WirdiNative), kept compatible;
//  - a browser, used for the preview and the installable web version;
//  - the store shells (Android and iPhone), which plug in here when they are built.
const shell = typeof window !== 'undefined' && window.WirdiNative ? window.WirdiNative : null;
const STORE_KEY = 'wirdi-state';

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

const has = (name) => !!shell && typeof shell[name] === 'function';

// Inside another page (a preview frame) the browser refuses downloads and often the position.
const framed = safe(() => typeof window !== 'undefined' && window.self !== window.top, true);

/** False when the page that embeds this one has switched a browser feature off. */
function allowed(feature) {
  if (typeof document === 'undefined') return false;
  const policy = document.permissionsPolicy || document.featurePolicy;
  if (!policy || typeof policy.allowsFeature !== 'function') return true;
  return safe(() => policy.allowsFeature(feature), true);
}

export const native = {
  onPhone: !!shell,
  platform: shell ? 'android' : 'web',

  loadState() {
    return shell ? safe(() => shell.loadState(), '') : safe(() => localStorage.getItem(STORE_KEY), '') || '';
  },
  saveState(json) {
    return safe(shell ? () => shell.saveState(json) : () => (localStorage.setItem(STORE_KEY, json), true), false);
  },
  /** Hands the planned reminders to the phone. In a browser they are only kept for inspection. */
  scheduleAll(json) {
    if (shell) safe(() => shell.scheduleAll(json));
    else if (typeof window !== 'undefined') window.__wirdiSchedule = json;
  },
  takePending() {
    return shell ? safe(() => shell.takePending(), '') : '';
  },
  info() {
    if (shell) return safe(() => JSON.parse(shell.info()), {});
    return {
      sdk: 0,
      notifications: false,
      exact: true,
      night: safe(() => window.matchMedia('(prefers-color-scheme: dark)').matches, false),
      version: 'web',
    };
  },
  requestNotifications() {
    if (shell) safe(() => shell.requestNotifications());
  },
  openNotificationSettings() {
    if (shell) safe(() => shell.openNotificationSettings());
  },
  openAppSettings() {
    if (shell) safe(() => shell.openAppSettings());
  },
  openAlarmSettings() {
    if (shell) safe(() => shell.openAlarmSettings());
  },
  testNotification(seconds) {
    if (shell) safe(() => shell.testNotification(seconds));
  },
  tick() {
    if (shell) safe(() => shell.tick());
  },
  buzz(ms) {
    if (shell) safe(() => shell.buzz(ms));
  },
  setChrome(color, lightIcons) {
    if (shell) safe(() => shell.setChrome(color, lightIcons));
  },
  keepAwake(on) {
    if (shell) safe(() => shell.keepAwake(!!on));
  },
  launchRoute() {
    return shell ? safe(() => shell.launchRoute(), '') : '';
  },

  /** True when this build can write and read a backup file. */
  canSaveFiles() {
    return !!shell || !framed;
  },
  /** True when links to other sites open through the shell instead of an ordinary link. */
  opensLinksItself() {
    return has('openUrl');
  },
  exportBackup(text, filename) {
    if (shell) {
      safe(() => shell.exportBackup(text, filename));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = filename;
    a.click();
  },
  /** Asks for a backup file. The shell answers through the "imported" event; a browser reads the file here. */
  importBackup(onText) {
    if (shell) {
      safe(() => shell.importBackup());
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
   */
  getPosition() {
    return new Promise((resolve, reject) => {
      if (has('getPosition')) {
        // Store shells answer through window.__wirdi.onNative('position', json).
        native._positionWaiters.push({ resolve, reject });
        safe(() => shell.getPosition());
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
  /** Called by the shell with a position, or with an error word. */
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
    if (has('openUrl')) safe(() => shell.openUrl(url));
    else if (typeof window !== 'undefined') safe(() => window.open(url, '_blank', 'noopener'));
  },
};
