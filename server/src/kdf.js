// How a password becomes the two keys of an account, for Node (tests and tools).
// server/public/kdf.js does the same steps in a browser. The server itself never runs this on a real
// password: the app derives the keys on the phone and sends only the auth key.
import { pbkdf2, createHmac } from 'node:crypto';

export const KDF_ROUNDS = 600000;

const hmac = (key, label) => createHmac('sha256', key).update(label).digest();

/**
 * master    = PBKDF2-HMAC-SHA256(password, "wirdi:" + lowercase(email) + ":" + saltHex, 600000 rounds, 32 bytes)
 * authKey   = HMAC-SHA256(master, "wirdi-auth-v1")   -> hex, sent to the server
 * backupKey = HMAC-SHA256(master, "wirdi-backup-v1") -> 32 bytes, stays on the device
 * The password is put in Unicode form NFC first, so the same password typed on two keyboards gives the same keys.
 */
export function deriveKeys(password, email, saltHex) {
  const salt = `wirdi:${email.toLowerCase()}:${saltHex}`;
  return new Promise((resolve, reject) => {
    pbkdf2(password.normalize('NFC'), salt, KDF_ROUNDS, 32, 'sha256', (err, master) => {
      if (err) return reject(err);
      resolve({ authKey: hmac(master, 'wirdi-auth-v1').toString('hex'), backupKey: hmac(master, 'wirdi-backup-v1') });
    });
  });
}
