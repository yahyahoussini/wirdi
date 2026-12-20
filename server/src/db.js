// The one SQLite file and every question the server asks it. All statements are prepared here, once,
// with placeholders: no value from a caller is ever pasted into SQL.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// What is kept, and nothing else. There is no column for an address, a device, a place, or for which
// prayers, pages or adhkar a person logged. Times about a person are days, never hours.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  auth_salt     BLOB NOT NULL,
  auth_hash     BLOB NOT NULL,
  kdf_salt      TEXT NOT NULL,
  created_day   TEXT NOT NULL,
  last_seen_day TEXT NOT NULL,
  lang          TEXT NOT NULL,
  platform      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);
CREATE INDEX IF NOT EXISTS accounts_created ON accounts (created_day);
CREATE INDEX IF NOT EXISTS accounts_seen ON accounts (last_seen_day);

CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY,
  token_hash  BLOB NOT NULL UNIQUE,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  expires_day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);

CREATE TABLE IF NOT EXISTS backups (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  day        TEXT NOT NULL,
  data       BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS pulse_totals (
  day      TEXT NOT NULL,
  lang     TEXT NOT NULL,
  platform TEXT NOT NULL,
  reports  INTEGER NOT NULL DEFAULT 0,
  prayers  INTEGER NOT NULL DEFAULT 0,
  pages    INTEGER NOT NULL DEFAULT 0,
  adhkar   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, lang, platform)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS admins (
  email      TEXT PRIMARY KEY,
  pass_salt  BLOB NOT NULL,
  pass_hash  BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  BLOB PRIMARY KEY,
  admin_email TEXT NOT NULL REFERENCES admins (email) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  admin_email TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_id   TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value BLOB NOT NULL
);
`;

const ACCOUNT_LIST_WHERE = `
  WHERE (:q = '' OR a.email LIKE :like ESCAPE '\\' OR a.id = :q)
    AND (:status = '' OR a.status = :status)`;

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'wirdi.db');
  const db = new DatabaseSync(file);
  // WAL lets the admin command line work while the server runs (each waits up to 5 seconds for the
  // other). secure_delete overwrites erased rows, so a deleted account does not linger in free pages.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  db.exec(SCHEMA);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Some file systems have no permissions to set.
  }

  const p = (sql) => db.prepare(sql);
  const q = {
    // Accounts
    accountByEmail: p('SELECT * FROM accounts WHERE email = ?'),
    accountById: p('SELECT * FROM accounts WHERE id = ?'),
    addAccount: p(`INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform)
                   VALUES (:id, :email, :authSalt, :authHash, :kdfSalt, :day, :day, :lang, :platform)`),
    // Only ever moves forward, and only when the day changed: at most one write a day per account.
    markSeen: p('UPDATE accounts SET last_seen_day = :day WHERE id = :id AND last_seen_day < :day'),
    setLang: p('UPDATE accounts SET lang = ? WHERE id = ?'),
    setPlatform: p('UPDATE accounts SET platform = ? WHERE id = ?'),
    setAuth: p('UPDATE accounts SET auth_salt = :authSalt, auth_hash = :authHash, kdf_salt = :kdfSalt WHERE id = :id'),
    setStatus: p('UPDATE accounts SET status = ? WHERE id = ?'),
    dropAccount: p('DELETE FROM accounts WHERE id = ?'),

    // App sessions (only the SHA-256 of a token is here)
    addSession: p('INSERT INTO sessions (token_hash, account_id, expires_day) VALUES (?, ?, ?)'),
    sessionByHash: p(`SELECT s.expires_day, a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?`),
    dropSession: p('DELETE FROM sessions WHERE token_hash = ?'),
    dropSessionsOf: p('DELETE FROM sessions WHERE account_id = ?'),
    dropOtherSessions: p('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?'),
    dropOldSessions: p('DELETE FROM sessions WHERE expires_day < ?'),
    keepNewestSessions: p(`DELETE FROM sessions WHERE account_id = :id
                           AND id NOT IN (SELECT id FROM sessions WHERE account_id = :id ORDER BY id DESC LIMIT :keep)`),
    countSessionsOf: p('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?'),

    // Backups (opaque bytes)
    backupInfo: p('SELECT version, day, length(data) AS bytes FROM backups WHERE account_id = ?'),
    backupGet: p('SELECT version, day, data FROM backups WHERE account_id = ?'),
    backupPut: p(`INSERT INTO backups (account_id, version, day, data) VALUES (:id, :version, :day, :data)
                  ON CONFLICT (account_id) DO UPDATE SET version = excluded.version, day = excluded.day, data = excluded.data`),
    dropBackup: p('DELETE FROM backups WHERE account_id = ?'),

    // Anonymous totals
    pulseAdd: p(`INSERT INTO pulse_totals (day, lang, platform, reports, prayers, pages, adhkar)
                 VALUES (:day, :lang, :platform, 1, :prayers, :pages, :adhkar)
                 ON CONFLICT (day, lang, platform) DO UPDATE SET reports = reports + 1,
                   prayers = prayers + excluded.prayers, pages = pages + excluded.pages, adhkar = adhkar + excluded.adhkar`),
    pulseByDay: p(`SELECT day, SUM(reports) AS reports, SUM(prayers) AS prayers, SUM(pages) AS pages, SUM(adhkar) AS adhkar
                   FROM pulse_totals WHERE day >= ? AND day <= ? GROUP BY day`),

    // Admins
    adminByEmail: p('SELECT * FROM admins WHERE email = ?'),
    addAdmin: p('INSERT INTO admins (email, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, ?)'),
    dropAdmin: p('DELETE FROM admins WHERE email = ?'),
    listAdmins: p('SELECT email, created_at FROM admins ORDER BY email'),
    addAdminSession: p('INSERT INTO admin_sessions (token_hash, admin_email, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    adminSession: p('SELECT * FROM admin_sessions WHERE token_hash = ?'),
    slideAdminSession: p('UPDATE admin_sessions SET expires_at = ? WHERE token_hash = ?'),
    dropAdminSession: p('DELETE FROM admin_sessions WHERE token_hash = ?'),
    dropOldAdminSessions: p('DELETE FROM admin_sessions WHERE expires_at <= ?'),
    addAudit: p('INSERT INTO audit (at, admin_email, action, target_id) VALUES (?, ?, ?, ?)'),
    auditCount: p('SELECT COUNT(*) AS n FROM audit'),
    auditPage: p('SELECT id, at, admin_email, action, target_id FROM audit ORDER BY id DESC LIMIT ? OFFSET ?'),

    // What the dashboard shows
    countByStatus: p('SELECT status, COUNT(*) AS n FROM accounts GROUP BY status'),
    countByLang: p('SELECT lang, COUNT(*) AS n FROM accounts GROUP BY lang'),
    countByPlatform: p('SELECT platform, COUNT(*) AS n FROM accounts GROUP BY platform'),
    newByDay: p('SELECT created_day AS day, COUNT(*) AS n FROM accounts WHERE created_day >= ? GROUP BY created_day'),
    seenSince: p('SELECT COUNT(*) AS n FROM accounts WHERE last_seen_day >= ?'),
    backupTotals: p('SELECT COUNT(*) AS n, COALESCE(SUM(length(data)), 0) AS bytes FROM backups'),
    accountCount: p(`SELECT COUNT(*) AS n FROM accounts a ${ACCOUNT_LIST_WHERE}`),
    accountPage: p(`SELECT a.id, a.email, a.created_day, a.last_seen_day, a.lang, a.platform, a.status,
                      EXISTS (SELECT 1 FROM backups b WHERE b.account_id = a.id) AS has_backup
                    FROM accounts a ${ACCOUNT_LIST_WHERE}
                    ORDER BY a.created_day DESC, a.rowid DESC LIMIT :limit OFFSET :offset`),
    accountRow: p(`SELECT a.id, a.email, a.created_day, a.last_seen_day, a.lang, a.platform, a.status,
                     EXISTS (SELECT 1 FROM backups b WHERE b.account_id = a.id) AS has_backup
                   FROM accounts a WHERE a.id = ?`),

    metaGet: p('SELECT value FROM meta WHERE key = ?'),
    metaAdd: p('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)'),
  };

  /** Runs `fn` as one change: all of it happens or none of it. `fn` must not wait for anything. */
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /** A random secret that stays the same across restarts, made the first time it is asked for. */
  function secret(name) {
    q.metaAdd.run(name, randomBytes(32));
    return Buffer.from(q.metaGet.get(name).value);
  }

  /** After an erase: fold the write-ahead file back in, so the erased rows are gone from it too. */
  function settle() {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // Another reader may be in the way; the next checkpoint does it.
    }
  }

  return { db, q, tx, secret, settle, file };
}
