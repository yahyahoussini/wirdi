// The one SQLite file and every question the server asks it. All statements are prepared here, once,
// with placeholders: no value from a caller is ever pasted into SQL.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// What is kept, and nothing else. There is no column for an address, a device or a place, and none for
// which prayer was prayed or which page was read. Times about a person are days, never hours.
// The one table about worship is "progress": five numbers a day, and only for an account that agreed
// to share them (share_progress = 1, with the day of that consent). It is emptied when they stop.
// The last three tables are about no person: the Quran text file the owner uploaded (one row, the
// bytes as they came), the daily facts he wrote, and a counter for each that only ever goes up, so a
// phone can tell that something changed, also after a delete.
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
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  share_progress    INTEGER NOT NULL DEFAULT 0 CHECK (share_progress IN (0, 1)),
  share_consent_day TEXT,
  streak            INTEGER NOT NULL DEFAULT 0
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

CREATE TABLE IF NOT EXISTS progress (
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  prayers     INTEGER NOT NULL,
  on_time     INTEGER NOT NULL,
  pages       INTEGER NOT NULL,
  adhkar      INTEGER NOT NULL,
  tasbih      INTEGER NOT NULL,
  updated_day TEXT NOT NULL,
  PRIMARY KEY (account_id, day)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS progress_day ON progress (day);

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

CREATE TABLE IF NOT EXISTS quran_text (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  version      INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  uploaded_day TEXT NOT NULL,
  data         BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS facts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  status      TEXT NOT NULL CHECK (status IN ('draft', 'published')),
  ar          TEXT NOT NULL DEFAULT '',
  fr          TEXT NOT NULL DEFAULT '',
  en          TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL,
  created_day TEXT NOT NULL,
  updated_day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS facts_status ON facts (status, id);

CREATE TABLE IF NOT EXISTS content_versions (
  name    TEXT PRIMARY KEY,
  version INTEGER NOT NULL
) WITHOUT ROWID;
`;

// Columns that came after the first release. A new database has them from the table above; one made
// by the older server gets them here, on start. The two definitions must say the same.
const ADDED_COLUMNS = [
  ['accounts', 'share_progress', 'INTEGER NOT NULL DEFAULT 0 CHECK (share_progress IN (0, 1))'],
  ['accounts', 'share_consent_day', 'TEXT'],
  ['accounts', 'streak', 'INTEGER NOT NULL DEFAULT 0'],
];

/**
 * Brings an older database up to today's tables. New tables (progress, and later the Quran text and
 * the facts) come from SCHEMA, which only makes what is missing; this adds the columns.
 */
function upgrade(db) {
  const missing = () => ADDED_COLUMNS.filter(([table, column]) => !db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column));
  if (!missing().length) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Asked again inside the change: the command line may have opened the same file a moment before.
    for (const [table, column, definition] of missing()) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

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
  upgrade(db);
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
    addAccount: p(`INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform, share_progress, share_consent_day)
                   VALUES (:id, :email, :authSalt, :authHash, :kdfSalt, :day, :day, :lang, :platform, :share, :consentDay)`),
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

    // Shared progress: only for an account that agreed, and gone the moment it stops.
    // Switching on keeps the day of the consent; an account that shares already keeps its first day.
    startSharing: p('UPDATE accounts SET share_progress = 1, share_consent_day = :day WHERE id = :id AND share_progress = 0'),
    stopSharing: p('UPDATE accounts SET share_progress = 0, share_consent_day = NULL, streak = 0 WHERE id = ?'),
    setStreak: p('UPDATE accounts SET streak = ? WHERE id = ?'),
    progressPut: p(`INSERT INTO progress (account_id, day, prayers, on_time, pages, adhkar, tasbih, updated_day)
                    VALUES (:id, :day, :prayers, :onTime, :pages, :adhkar, :tasbih, :today)
                    ON CONFLICT (account_id, day) DO UPDATE SET prayers = excluded.prayers, on_time = excluded.on_time,
                      pages = excluded.pages, adhkar = excluded.adhkar, tasbih = excluded.tasbih, updated_day = excluded.updated_day`),
    progressDays: p(`SELECT day, prayers, on_time, pages, adhkar, tasbih FROM progress
                     WHERE account_id = :id AND day >= :from AND day <= :to ORDER BY day`),
    progressSums: p(`SELECT COUNT(*) AS days, COALESCE(SUM(prayers), 0) AS prayers, COALESCE(SUM(on_time), 0) AS on_time,
                       COALESCE(SUM(pages), 0) AS pages, COALESCE(SUM(adhkar), 0) AS adhkar
                     FROM progress WHERE account_id = :id AND day >= :from AND day <= :to`),
    progressUpdated: p('SELECT MAX(updated_day) AS day FROM progress WHERE account_id = ?'),
    dropProgressOf: p('DELETE FROM progress WHERE account_id = ?'),
    dropOldProgressOf: p('DELETE FROM progress WHERE account_id = ? AND day < ?'),
    dropOldProgress: p('DELETE FROM progress WHERE day < ?'),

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
                      a.share_progress, a.share_consent_day, a.streak,
                      EXISTS (SELECT 1 FROM backups b WHERE b.account_id = a.id) AS has_backup
                    FROM accounts a ${ACCOUNT_LIST_WHERE}
                    ORDER BY a.created_day DESC, a.rowid DESC LIMIT :limit OFFSET :offset`),
    accountRow: p(`SELECT a.id, a.email, a.created_day, a.last_seen_day, a.lang, a.platform, a.status,
                     a.share_progress, a.share_consent_day, a.streak,
                     EXISTS (SELECT 1 FROM backups b WHERE b.account_id = a.id) AS has_backup
                   FROM accounts a WHERE a.id = ?`),

    // Content the owner manages. The Quran text is one row; its bytes go in and come out untouched.
    quranInfo: p('SELECT version, sha256, uploaded_day, length(data) AS bytes FROM quran_text WHERE id = 1'),
    quranData: p('SELECT sha256, data FROM quran_text WHERE id = 1'),
    quranPut: p(`INSERT INTO quran_text (id, version, sha256, uploaded_day, data) VALUES (1, :version, :sha256, :day, :data)
                 ON CONFLICT (id) DO UPDATE SET version = excluded.version, sha256 = excluded.sha256,
                   uploaded_day = excluded.uploaded_day, data = excluded.data`),
    dropQuran: p('DELETE FROM quran_text WHERE id = 1'),
    factById: p('SELECT * FROM facts WHERE id = ?'),
    factAdd: p(`INSERT INTO facts (status, ar, fr, en, source, created_day, updated_day)
                VALUES (:status, :ar, :fr, :en, :source, :day, :day)`),
    factSet: p('UPDATE facts SET status = :status, ar = :ar, fr = :fr, en = :en, source = :source, updated_day = :day WHERE id = :id'),
    dropFact: p('DELETE FROM facts WHERE id = ?'),
    factCounts: p(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'published'), 0) AS published FROM facts`),
    factCount: p(`SELECT COUNT(*) AS n FROM facts WHERE (:status = '' OR status = :status)`),
    factPage: p(`SELECT * FROM facts WHERE (:status = '' OR status = :status) ORDER BY id DESC LIMIT :limit OFFSET :offset`),
    factsPublished: p(`SELECT id, ar, fr, en, source FROM facts WHERE status = 'published' ORDER BY id`),
    // Counters that never go down ("quran", "facts"): no row yet reads as 0.
    versionGet: p('SELECT version FROM content_versions WHERE name = ?'),
    versionBump: p(`INSERT INTO content_versions (name, version) VALUES (?, 1)
                    ON CONFLICT (name) DO UPDATE SET version = version + 1`),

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
