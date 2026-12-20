// How a password becomes the two keys of an account, for browsers (WebCrypto). The app and the
// delete-account page both load this file; server/src/kdf.js is the same for Node and the tests
// check that the two agree. Also loads in Node 24, which has WebCrypto built in.

export const KDF_ROUNDS = 600000;

const text = new TextEncoder();
const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * master    = PBKDF2-HMAC-SHA256(password, "wirdi:" + lowercase(email) + ":" + saltHex, 600000 rounds, 32 bytes)
 * authKey   = HMAC-SHA256(master, "wirdi-auth-v1")   -> hex, sent to the server
 * backupKey = HMAC-SHA256(master, "wirdi-backup-v1") -> 32 bytes, stays on the device
 * The password is put in Unicode form NFC first, so the same password typed on two keyboards gives the same keys.
 */
export async function deriveKeys(password, email, saltHex) {
  const subtle = globalThis.crypto.subtle;
  const salt = text.encode(`wirdi:${email.toLowerCase()}:${saltHex}`);
  const typed = await subtle.importKey('raw', text.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const master = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ROUNDS }, typed, 256);
  const signer = await subtle.importKey('raw', master, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const authKey = new Uint8Array(await subtle.sign('HMAC', signer, text.encode('wirdi-auth-v1')));
  const backupKey = new Uint8Array(await subtle.sign('HMAC', signer, text.encode('wirdi-backup-v1')));
  return { authKey: toHex(authKey), backupKey };
}

/** A fresh salt for a new account or a new password: 16 random bytes as 32 hex characters. */
export function newSalt() {
  return toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
}

// A sealed backup is: one format byte (1), a 12-byte nonce, then the AES-256-GCM output.
const FORMAT = 1;
const aesKey = (backupKey, use) => globalThis.crypto.subtle.importKey('raw', backupKey, 'AES-GCM', false, [use]);

/** Encrypts backup bytes with the backup key. The result is what the server stores, unread. */
export async function sealBackup(backupKey, plain) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(backupKey, 'encrypt');
  const sealed = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(13 + sealed.length);
  out[0] = FORMAT;
  out.set(iv, 1);
  out.set(sealed, 13);
  return out;
}

/** Opens a sealed backup. Throws when the key is wrong or a single byte was changed. */
export async function openBackup(backupKey, sealed) {
  if (sealed.length < 29 || sealed[0] !== FORMAT) throw new Error('Not a Wirdi backup.');
  const key = await aesKey(backupKey, 'decrypt');
  return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(1, 13) }, key, sealed.subarray(13)));
}
