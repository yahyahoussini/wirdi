// The optional account: sign-up, sign-in, backup, restore, sharing, and the quiet upkeep.
// The password is used here to derive two keys and then dropped. Only the auth key goes to the
// server; the backup key stays on the phone, in the session. Nothing here writes to a log.
import { deriveKeys, newSalt, sealBackup, openBackup } from '../../server/public/kdf.js';
import { BUILD } from '../build-info.js';
import { createApi, ApiError } from './api.js';
import { getSession, startSession, patchSession, forgetSession, endSession } from './session.js';
import { progressSummary } from './progress.js';
import { content } from '../content/remote.js';
import { getState, exportBackup, importBackup } from '../state.js';
import { native } from '../native.js';
import { dayKey } from '../lib/dates.js';
import { lang } from '../i18n/index.js';

export const MIN_PASSWORD = 10;
/** The quiet upkeep runs at most this often. A try that failed counts too, so a server in trouble is left alone. */
export const UPKEEP_EVERY_MS = 6 * 60 * 60 * 1000;

// The server takes plain ASCII emails only, because the keys are built from the lower-case email.
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const cleanEmail = (text) => String(text || '').trim().toLowerCase();
const letters = (password) => [...String(password || '').normalize('NFC')].length;

function emailProblem(email) {
  const address = cleanEmail(email);
  if (!address) return 'need_email';
  return address.length <= 254 && EMAIL.test(address) ? '' : 'need_email_shape';
}

function newPasswordProblem(password, again) {
  if (letters(password) < MIN_PASSWORD) return 'need_password_length';
  return password === again ? '' : 'need_password_match';
}

/** What stops a form from being sent, as an error code, or '' when it can go. */
export const checkSignIn = ({ email, password }) => emailProblem(email) || (password ? '' : 'need_password');
// `share` false is a server that does not offer sharing: then no yes is asked for.
export const checkCreate = ({ email, password, again, agree, share = true }) =>
  emailProblem(email) || (password ? '' : 'need_password') || newPasswordProblem(password, again) || (!share || agree === true ? '' : 'need_consent');
export const checkNewPassword = ({ current, password, again }) => (current ? '' : 'need_password') || newPasswordProblem(password, again);

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(String(hex).match(/../g) || [], (pair) => parseInt(pair, 16));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function toBase64(bytes) {
  let binary = '';
  // In pieces: one call with a whole backup would pass more arguments than a phone allows.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const codeOf = (err) => (err instanceof ApiError ? err.code : 'unknown');
const platform = () => (['android', 'ios', 'web'].includes(native.platform) ? native.platform : 'web');
const stop = (code) => {
  if (code) throw new ApiError(code);
};

/** Both keys of an account. Fails with 'unsupported' where the browser has no WebCrypto (a page not served over https). */
async function keysFor(password, email, salt) {
  if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/.test(salt)) throw new ApiError('server_error');
  try {
    return await deriveKeys(password, email, salt);
  } catch {
    throw new ApiError('unsupported');
  }
}

function freshSalt() {
  try {
    return newSalt();
  } catch {
    throw new ApiError('unsupported');
  }
}

// The backup file as Settings writes it, without its line breaks: the server takes 1 MB at most.
function backupText() {
  const text = exportBackup();
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

/** A fingerprint of what the app holds, to tell whether it changed since the last backup. */
export async function dataMark() {
  const state = getState();
  // The moment the position was last read changes at every start. Alone it is not worth a new backup.
  const steady = { ...state, settings: { ...state.settings, loc: { ...state.settings.loc, at: 0 } } };
  try {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(steady)));
    return toHex(new Uint8Array(hash)).slice(0, 32);
  } catch {
    throw new ApiError('unsupported');
  }
}

/**
 * The account's actions. `api` and `now` can be replaced (the tests do). `offers` gives what the
 * server offers at the moment, { signup, sharing }; nothing about sharing is asked or sent while
 * the server does not take it.
 * Every action rejects with an ApiError; its `code` is what the screen puts into words.
 */
export function makeAccount({ api = createApi(), now = () => Date.now(), offers = () => ({ signup: true, sharing: true }) } = {}) {
  let running = null;
  let last = Promise.resolve();
  const today = () => dayKey(new Date(now()));
  const sharingOpen = () => offers().sharing === true;

  /**
   * One action at a time. Two backups sent together (a press on "Back up now" while the upkeep
   * runs) would look to the server like two phones, and the second would be refused.
   */
  function inTurn(work) {
    const mine = last.then(work, work);
    last = mine.catch(() => {});
    return mine;
  }

  /** Runs a call that needs the sign-in. A 401 means the server no longer knows it, so the phone forgets it too. */
  async function signedIn(work) {
    const s = getSession();
    if (!s || !s.token) throw new ApiError('ended');
    try {
      return await work(s);
    } catch (err) {
      if (codeOf(err) !== 'unauthorized') throw err;
      endSession();
      throw new ApiError('ended', { status: 401 });
    }
  }

  function open(answer, keys, extra = {}) {
    const account = answer && answer.account;
    if (!account || typeof answer.token !== 'string' || !answer.token || typeof account.email !== 'string') throw new ApiError('server_error');
    startSession({ email: account.email, token: answer.token, backupKey: toHex(keys.backupKey), share: account.shareProgress === true, ...extra });
    return account;
  }

  async function sendProgress() {
    await signedIn(async (s) => {
      try {
        await api.putProgress(s.token, progressSummary(today()));
      } catch (err) {
        // Sharing was switched off elsewhere: believe the server and stop sending.
        if (codeOf(err) === 'sharing_off') patchSession({ share: false, sharedDay: '' });
        throw err;
      }
      patchSession({ sharedDay: today() });
    });
  }

  /**
   * Seals the app's data with the backup key and stores it. `keepPhone` is the person's choice to
   * replace a backup another phone saved. Without it such a backup is never overwritten.
   */
  async function backUp({ keepPhone = false } = {}) {
    return signedIn(async (s) => {
      const force = keepPhone || s.replaceBackup;
      if (s.conflict && !force) throw new ApiError('conflict', { status: 409, version: s.conflict });
      const mark = await dataMark();
      let data;
      try {
        data = toBase64(await sealBackup(fromHex(s.backupKey), new TextEncoder().encode(backupText())));
      } catch {
        throw new ApiError('unsupported');
      }
      let saved;
      let base = force && s.conflict ? s.conflict : s.backupVersion;
      for (let attempt = 0; !saved; attempt++) {
        try {
          saved = await api.putBackup(s.token, data, base);
        } catch (err) {
          if (codeOf(err) !== 'conflict') throw err;
          // The server holds a version this phone did not build on. Go on only when the person chose
          // this phone's data, when the stored backup is sealed with an old password, or when nothing is stored.
          if (attempt > 0 || (!force && err.version)) {
            patchSession({ conflict: err.version });
            throw err;
          }
          base = err.version;
        }
      }
      if (!Number.isInteger(saved.version)) throw new ApiError('server_error');
      patchSession({ backupVersion: saved.version, backupDay: saved.at, backupMark: mark, conflict: 0, replaceBackup: false });
      return { at: saved.at };
    });
  }

  /** Replaces what is on this phone with the stored backup. */
  async function restore() {
    return signedIn(async (s) => {
      let stored;
      try {
        stored = await api.getBackup(s.token);
      } catch (err) {
        if (codeOf(err) === 'not_found') throw new ApiError('no_backup', { status: 404 });
        throw err;
      }
      if (typeof stored.data !== 'string' || !Number.isInteger(stored.version)) throw new ApiError('server_error');
      let text;
      try {
        text = new TextDecoder().decode(await openBackup(fromHex(s.backupKey), fromBase64(stored.data)));
      } catch {
        throw new ApiError('cannot_open');
      }
      if (!importBackup(text)) throw new ApiError('bad_backup');
      patchSession({ backupVersion: stored.version, backupDay: stored.at, backupMark: await dataMark(), conflict: 0, replaceBackup: false });
      return { at: stored.at };
    });
  }

  /** Progress, then a backup when the data changed. Never throws; the result is kept for the Account page. */
  async function sync() {
    patchSession({ syncAt: now(), syncDay: today() });
    let result = 'ok';
    const attempt = async (work) => {
      try {
        await work();
      } catch (err) {
        if (result === 'ok') result = codeOf(err);
      }
    };
    const s = getSession();
    if (!s || !s.token) return 'signed-out';
    // While this phone and the account hold different backups nothing is sent: the person chooses first.
    if (s.conflict && !s.replaceBackup) result = 'conflict';
    else {
      // Where the server has closed sharing it would refuse the numbers, so none are sent.
      if (s.share && sharingOpen()) await attempt(sendProgress);
      const after = getSession();
      if (after && after.token) {
        await attempt(async () => {
          if ((await dataMark()) !== after.backupMark) await backUp();
        });
      }
    }
    patchSession({ lastResult: result });
    return result;
  }

  const actions = {
    /**
     * A new account. Where the server offers sharing, the box about it has to be ticked: `agree`
     * must be true. Where it does not, the account is made without sharing and says nothing of it.
     */
    async create({ email, password, again, agree }) {
      const share = sharingOpen();
      stop(checkCreate({ email, password, again, agree, share }));
      const address = cleanEmail(email);
      const salt = freshSalt();
      const keys = await keysFor(password, address, salt);
      const fields = { email: address, authKey: keys.authKey, salt, lang: lang(), platform: platform(), consent: true };
      if (share) Object.assign(fields, { shareProgress: true, shareConsent: true });
      let answer;
      try {
        answer = await api.signUp(fields);
      } catch (err) {
        if (codeOf(err) === 'conflict') throw new ApiError('exists', { status: 409 });
        throw err;
      }
      open(answer, keys);
      // The first backup and the first numbers go at once; if that fails the upkeep tries again later.
      await sync();
      return { email: address };
    },

    /** Signs in. `backup` in the answer tells the screen to offer a restore. */
    async signIn({ email, password }) {
      stop(checkSignIn({ email, password }));
      const address = cleanEmail(email);
      const { salt } = await api.salt(address);
      const keys = await keysFor(password, address, salt);
      const answer = await api.signIn({ email: address, authKey: keys.authKey, platform: platform() });
      const stored = answer && answer.account && answer.account.backup;
      const version = stored && Number.isInteger(stored.version) ? stored.version : 0;
      // A stored backup is not on this phone yet: nothing is sent until the person takes it or keeps the phone's data.
      open(answer, keys, { conflict: version });
      if (!version) await sync();
      return { email: address, backup: version ? { at: typeof stored.at === 'string' ? stored.at : '' } : null };
    },

    /** The phone forgets the sign-in even when the server cannot be told; there it runs out by itself. */
    async signOut() {
      const s = getSession();
      if (s && s.token) await api.signOut(s.token).catch(() => {});
      forgetSession();
    },

    async backUp({ keepPhone = false } = {}) {
      const held = !!(getSession() || {}).conflict;
      const saved = await backUp({ keepPhone });
      patchSession({ lastResult: 'ok' });
      // Sending was held while the two backups differed.
      if (held && getSession().share && sharingOpen()) await sendProgress().catch(() => {});
      return saved;
    },

    async restore() {
      const held = !!(getSession() || {}).conflict;
      const taken = await restore();
      patchSession({ lastResult: 'ok' });
      if (held && getSession().share && sharingOpen()) await sendProgress().catch(() => {});
      return taken;
    },

    /** Starts or stops sharing. Starting needs the person's clear yes: `agree` must be true. */
    async setSharing(on, agree = false) {
      if (on && agree !== true) throw new ApiError('need_consent');
      return signedIn(async (s) => {
        const answer = await api.patchAccount(s.token, on ? { shareProgress: true, shareConsent: true } : { shareProgress: false });
        const share = !!(answer && answer.account && answer.account.shareProgress === true);
        // A server that did not switch it on has not understood the request.
        if (on && !share) throw new ApiError('bad_request');
        patchSession({ share, sharedDay: '' });
        if (share && !s.conflict) await sendProgress().catch(() => {});
        return { share };
      });
    },

    /**
     * New keys from the new password. The stored backup was sealed with the old key, so a new one
     * is saved at once. `backedUp` false means that part failed and the upkeep will try again.
     */
    async changePassword({ current, password, again }) {
      stop(checkNewPassword({ current, password, again }));
      return signedIn(async (s) => {
        // A backup another phone saved could not be opened after the change. It has to be settled first.
        const { account } = await api.account(s.token);
        const stored = account && account.backup && Number.isInteger(account.backup.version) ? account.backup.version : 0;
        if (s.conflict || (stored && stored !== s.backupVersion && !s.replaceBackup)) {
          patchSession({ conflict: s.conflict || stored });
          throw new ApiError('backup_first');
        }
        const { salt } = await api.salt(s.email);
        const old = await keysFor(current, s.email, salt);
        const nextSalt = freshSalt();
        const next = await keysFor(password, s.email, nextSalt);
        await api.patchAccount(s.token, { authKey: old.authKey, newAuthKey: next.authKey, newSalt: nextSalt });
        patchSession({ backupKey: toHex(next.backupKey), backupMark: '', replaceBackup: true });
        let backedUp = true;
        try {
          await backUp();
          patchSession({ lastResult: 'ok' });
        } catch (err) {
          if (codeOf(err) === 'ended') throw err;
          backedUp = false;
          patchSession({ lastResult: codeOf(err) });
        }
        return { backedUp };
      });
    },

    /** Erases the account on the server. What is on the phone stays. */
    async deleteAccount({ password }) {
      stop(password ? '' : 'need_password');
      return signedIn(async (s) => {
        const { salt } = await api.salt(s.email);
        const keys = await keysFor(password, s.email, salt);
        await api.deleteAccount(s.token, keys.authKey);
        forgetSession();
      });
    },
  };

  const account = {};
  for (const name of Object.keys(actions)) account[name] = (...args) => inTurn(() => actions[name](...args));

  /**
   * The quiet upkeep, run when the app opens or comes back to the front. Without a sign-in it
   * makes no call at all. Resolves with what happened: 'off', 'signed-out', 'too-soon', 'ok' or an error code.
   */
  account.upkeep = ({ force = false } = {}) => {
    if (!BUILD.hasAccounts) return Promise.resolve('off');
    const s = getSession();
    if (!s || !s.token) return Promise.resolve('signed-out');
    const t = now();
    // A clock set back must not hold the upkeep off for ever.
    if (!force && s.syncAt && t >= s.syncAt && t - s.syncAt < UPKEEP_EVERY_MS) return Promise.resolve('too-soon');
    if (!running) {
      // The time is noted at once, so a second opening a moment later does not start a second run.
      patchSession({ syncAt: t, syncDay: today() });
      running = inTurn(sync).catch(() => 'unknown').then((result) => {
        running = null;
        return result;
      });
    }
    return running;
  };
  return account;
}

/** The account as the screens use it. It follows what the server last said it offers. */
export const account = makeAccount({ offers: () => content.offers() });
