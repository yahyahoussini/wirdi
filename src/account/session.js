// Who is signed in on this phone. It is kept under its own key, apart from the app's data, so that
// a backup or an exported file never carries the token or the backup key. The password is never here.
const SESSION_KEY = 'wirdi-account';
const listeners = new Set();
// undefined = not read yet; null = nobody is signed in.
let current;

/**
 * A fresh session. `share` is what the server last said about sharing; `backupVersion` is the last
 * backup this phone saved or took (0 = none); `conflict` is the version of a server backup this
 * phone has not taken yet (0 = none); `replaceBackup` is set after a password change, while the
 * stored backup is still sealed with the old key.
 */
const blank = () => ({
  email: '', token: '', backupKey: '', share: false,
  backupVersion: 0, backupDay: '', backupMark: '', conflict: 0, replaceBackup: false,
  sharedDay: '', syncDay: '', syncAt: 0, lastResult: '',
});

function storage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function read() {
  const store = storage();
  if (!store) return null;
  try {
    const saved = JSON.parse(store.getItem(SESSION_KEY) || 'null');
    return saved && typeof saved === 'object' && typeof saved.email === 'string' ? { ...blank(), ...saved } : null;
  } catch {
    return null;
  }
}

function write() {
  const store = storage();
  try {
    if (store && current) store.setItem(SESSION_KEY, JSON.stringify(current));
    else if (store) store.removeItem(SESSION_KEY);
  } catch {}
  for (const fn of listeners) fn();
}

/** The saved session, or null. With `ended` set it only remembers the email of a sign-in that ran out. */
export function getSession() {
  if (current === undefined) current = read();
  return current;
}

export const isSignedIn = () => {
  const s = getSession();
  return !!(s && s.token);
};

export function startSession(fields) {
  current = { ...blank(), ...fields };
  write();
  return current;
}

/** Changes some fields of the session. Does nothing when nobody is signed in. */
export function patchSession(fields) {
  if (!isSignedIn()) return null;
  current = { ...current, ...fields };
  write();
  return current;
}

/** Sign-out and account deletion: nothing about the account stays on the phone. */
export function forgetSession() {
  current = null;
  write();
}

/** The server no longer knows this sign-in. Only the email is kept, to offer signing in again. */
export function endSession() {
  const s = getSession();
  current = s && s.email ? { ...blank(), email: s.email, ended: true } : null;
  write();
}

export function watchSession(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Test helper: read the saved session again, as after a restart of the app. */
export function _reloadSession() {
  current = undefined;
}
