# Wirdi server

Optional accounts for the Wirdi app, an encrypted backup the server cannot read, anonymous totals,
the content the owner manages for the app (the Quran text file, daily facts), and the admin
dashboard. One Node.js process, one SQLite file, no outside service needed.

- App and API: `https://wirdi.brandhubos.cloud`
- Admin dashboard: `https://admin.wirdi.brandhubos.cloud`

## What the server knows, and what it does not

| Kept on the server | Never sent to the server |
|---|---|
| Account email, password hash, creation day, last-seen day, language, platform, status | The password, and the key of the backup |
| One encrypted backup per account (opaque bytes, encrypted on the phone) | The details in that backup: which prayer was prayed when, bookmarks, notes, settings |
| **Shared progress, only for accounts that agreed to it:** one row per day with five numbers (prayers logged, prayers on time, Quran pages, adhkar sets, counter total) and the current streak | Location, place name, device identifiers |
| Daily totals from phones that opted in, with no account and no address kept | |

The app works fully without an account. An account adds backup, moving to a new phone, and, when the
person agrees, sharing a daily summary of progress with the Wirdi team (the owner chose a dashboard
that shows each person's progress).

**Shared progress is sensitive data.** It shows a person's religious practice. The project research
(`05-accounts-and-dashboard.md`) found that Moroccan law 09-08 puts such data under prior
authorisation by the CNDP and express consent, that both app stores list it as a sensitive data type
to declare, and that EU law asks for explicit consent. So the rules built in here are:

- Sharing is off unless the person switched it on with a separate, plain statement
  (`shareProgress: true` together with `shareConsent: true`); the server keeps the day of that consent.
- The person can stop sharing at any time; the stored progress (the rows and the streak) is erased
  in the same step, and from then on nothing is taken from that phone.
- Erasing the account erases the progress too.
- No day's row is kept longer than 400 days: older rows are dropped, also for a person who no
  longer opens the app.
- For an account that does not share, no answer of the server holds anything of the progress.
- Every time an admin opens one person's progress, the audit log records it.
- Going live with this part needs the owner's legal steps first (CNDP, privacy policy, store forms).
- While `ALLOW_SHARING` is `0` (the default): `shareProgress: true` on sign-up or `PATCH` and every
  `PUT /api/v1/progress` answer `403 sharing_closed`, nothing is stored, and the dashboard says that
  sharing is switched off. Accounts and backups work as usual. Switching it to `0` later stops new
  progress from arriving but erases nothing; each person can still erase theirs.
  - A sign-up that is refused this way makes no account; a `PATCH` that is refused this way changes
    nothing of what came with it (language, password). `shareProgress: true` is refused whether or
    not `shareConsent` comes with it; a value that is not `true` or `false` is still a `400`.
  - `PUT /api/v1/progress` is refused before the token or the body is read, so the answer is
    `403 sharing_closed` also without a token.
  - `shareProgress: false` is always taken. What an account shared before stays visible to an admin
    (with the audit row) until the person erases it.
  - The app reads the switch as `sharing` in `GET /api/v1/content`; the dashboard reads it as
    `sharing` in `GET /admin/api/overview` and says it on the overview page.

Everything the server keeps about *when* a person used the app is a day (`YYYY-MM-DD`, UTC), never an
hour: the creation day, the last-seen day (written at most once a day per account), the day a session
ends and the day of the last backup. The caller's address is used only in memory, as a keyed hash, to
count tries; it is never written to the database or to the log. The log has one line per request
(time, side, method, route, status, duration) and no body, token, email or address.

## Run

```
node server/src/main.js            # needs Node 24 or newer, no packages to install
node --test server/test            # the tests
node server/src/cli.js admin:create you@example.com   # asks for the password on the terminal
```

All three are run from the repository root. `node --test server/test` works because
`server/test/index.js` loads every test file (Node 24 reads a folder name as one module);
`node --test "server/test/*.test.js"` runs the files one by one instead.
`server/test/dashboard.test.js` runs the dashboard's own script against the admin API with a small
stand-in for a browser page (`server/test/fake-page.js`). It checks what the screens say, not how
they look: a look in a real browser is still needed before a release.

A database made by an older version of the server is brought up to date when the server (or the
command line) opens it: the columns for sharing are added to `accounts`, and the tables that came
later are made, empty: `progress`, then `quran_text`, `facts` and `content_versions` for the content
the owner manages. Nothing is removed and no account starts to share by this.

Settings come from the environment:

| Name | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Port to listen on (plain HTTP; TLS is the reverse proxy's job) |
| `BIND` | all interfaces | Address to listen on. Use `127.0.0.1` when the reverse proxy runs on the same machine |
| `WIRDI_DATA` | `./data` | Folder of the SQLite file `wirdi.db` |
| `APP_HOST` | `wirdi.brandhubos.cloud` | Host name that serves the web app and `/api` |
| `ADMIN_HOST` | `admin.wirdi.brandhubos.cloud` | Host name that serves the dashboard and `/admin/api` |
| `APP_DIR` | `./dist/web` | Built web app (static files) |
| `TRUST_PROXY` | `1` | Read the caller's address from `X-Forwarded-For` (set `0` without a proxy) |
| `ALLOW_SIGNUP` | `1` | `0` closes the creation of new accounts |
| `ALLOW_SHARING` | `0` | `1` lets accounts share their progress with the team. It stays `0` until the owner has done the legal steps for sensitive data (see below) and switches it on himself |

The two host names are told apart by the `Host` header (a port in it is ignored). `/api` and the app's
files answer only on `APP_HOST`; `/admin/api` and the dashboard only on `ADMIN_HOST`; any other host
name, and each side's paths on the other host, get `404`. If `APP_DIR` does not exist the app host
still serves `/api`, `/delete-account` and a one-line page at `/`.

With `TRUST_PROXY=1` the address is the **last** entry of `X-Forwarded-For`, the one the proxy wrote
itself, and every answer carries `Strict-Transport-Security`. The server must then be reachable only
through the proxy; otherwise set `TRUST_PROXY=0`. An IPv6 address counts by its first 64 bits.

To try it on one machine: `APP_HOST=localhost ADMIN_HOST=admin.localhost TRUST_PROXY=0 node server/src/main.js`,
then open `http://localhost:8787`. The admin cookie is marked `Secure`, so the dashboard needs HTTPS,
or a browser that treats `admin.localhost` as a secure address.

## API for the app (`/api/v1`, JSON, on the app host)

Sessions use a bearer token (`Authorization: Bearer <token>`), because the phone app runs on its own
origin. CORS allows the app host (over https), `https://localhost` and `capacitor://localhost` only:
those get `Access-Control-Allow-Origin` with their own origin (never `*`) and their preflight is
answered; a preflight from any other origin gets `403`, and no other origin ever gets a CORS header.

The password never reaches the server in clear. The app derives two values from it on the device:
an **auth key** (sent as `authKey`, 64 hex characters) and a separate **backup key** (never sent).
The server stores only a salted scrypt hash of the auth key (N=2^15, r=8, p=1, 16-byte salt, 32 bytes).
Session tokens are 32 random bytes; the server stores only their SHA-256.

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/v1/health` | | `{ ok: true, version }` |
| `POST /api/v1/accounts/salt` | `{ email }` | `{ salt }` the per-email salt for key derivation (a stable fake salt for unknown emails) |
| `POST /api/v1/accounts` | `{ email, authKey, salt, lang, platform, consent: true, shareProgress?, shareConsent? }` | `201 { token, account }`; `409` when the email exists. `shareProgress: true` is accepted only with `shareConsent: true`, and only while `ALLOW_SHARING` is `1` (`403 sharing_closed` otherwise) |
| `POST /api/v1/sessions` | `{ email, authKey, platform }` | `{ token, account }`; `401` on a wrong pair, the same answer for an unknown email; `403 disabled` for a disabled account (only with the right key) |
| `DELETE /api/v1/sessions/current` | | `204` |
| `GET /api/v1/account` | | `{ account }` = `{ id, email, createdDay, lang, platform, shareProgress, backup: { version, bytes, at } or null }` |
| `PATCH /api/v1/account` | `{ lang? }` or `{ authKey, newAuthKey, newSalt }` | `{ account }`; a password change ends the other sessions (this one stays) |
| `PATCH /api/v1/account` | `{ shareProgress: true, shareConsent: true }` or `{ shareProgress: false }` | `{ account }`; switching it off erases the stored progress in the same transaction. Switching it on answers `403 sharing_closed` while `ALLOW_SHARING` is `0` |
| `PUT /api/v1/progress` | `{ streak, days: [ { day, prayers, onTime, pages, adhkar, tasbih } ] }` | `204`; replaces those days for this account. `403 sharing_closed` for everyone while `ALLOW_SHARING` is `0`. `403 sharing_off` when the account does not share. At most 62 days per call; each `day` is `YYYY-MM-DD`, not after tomorrow (server date) and not older than 400 days; `prayers` and `onTime` 0..5 with `onTime <= prayers`; `pages` 0..60; `adhkar` 0..12; `tasbih` 0..100000; `streak` 0..100000. Rows older than 400 days are dropped as new ones arrive |
| `DELETE /api/v1/account` | `{ authKey }` | `204`; the account, its backup, its shared progress and its sessions are erased at once |
| `GET /api/v1/backup` | | `{ version, at, data }` (`data` is base64) or `404` |
| `PUT /api/v1/backup` | `{ data, baseVersion }` | `{ version, at }`; `409 { version }` when `baseVersion` is not the stored one; at most 1 MB |
| `POST /api/v1/pulse` | `{ day, lang, platform, appVersion, prayers, pages, adhkar }` | `204`. No token is read, nothing about the caller is stored; the numbers are added to that day's totals |

The fields:

- `email`: at most 254 characters, plain ASCII, stored in lower case. Other alphabets are refused,
  because the keys are built from the lower-case email and that must come out the same on every phone.
- `authKey`, `newAuthKey`: 64 lower-case hex characters. `salt`, `newSalt`: 32 lower-case hex characters
  (16 random bytes, made by the app).
- `lang`: `en`, `fr` or `ar`. `platform`: `android`, `ios` or `web`. Signing in sets the account's
  platform to the phone that signed in.
- `at` (of a backup) is a day, `YYYY-MM-DD`. `baseVersion` is the version the phone last saw, `0` when
  it saw none; the first backup gets version 1.
- `data`: standard base64 with padding; the bytes after decoding are at most 1 MB (1,048,576).
- `day` (of a pulse): `YYYY-MM-DD`, within 2 days of the server's UTC day. `prayers` 0..5, `pages` 0..60,
  `adhkar` 0..12, whole numbers. `appVersion` is checked (a short version text) and not kept.
- `shareProgress`: `true` or `false`, nothing else (`"true"` or `1` is a `400`). `true` is taken only
  when `shareConsent` is exactly `true` in the same body; `shareConsent` alone changes nothing, and
  the `consent` of a sign-up is not that yes. The day of the consent is kept; saying yes again while
  sharing keeps the first day, and switching off and on again is a new consent with a new day.
  In a `PATCH` it may come together with `lang` or a password change; then all of it happens or none.
- `PUT /api/v1/progress`: `streak` and `days` are both needed; `days` may be an empty list (then only
  the streak changes). Every number is a whole number. A day that is sent replaces the stored row of
  that day; a day that is not sent stays as it is. One bad part refuses the whole body (`400`) and
  nothing of it is stored; so does the same `day` twice in one body. An account that does not share
  gets `403 sharing_off` whatever the body holds. The rows of each day carry the day they were last
  sent, nothing finer. Rows older than 400 days are dropped for that account each time it sends,
  and for every account when the server's day changes.
- Unknown fields are ignored. A body must be labelled `Content-Type: application/json` (`415` otherwise).

Errors are `{ error: "<code>", message }` with the codes `bad_request` (400, 415), `unauthorized` (401),
`disabled`, `signup_closed`, `wrong_key`, `sharing_off`, `sharing_closed`, `forbidden` (403), `not_found` (404), `method_not_allowed` (405),
`conflict` (409), `too_large` (413), `rate_limited` (429, with `Retry-After`), `server_error` (500) and
`busy` (503, with `Retry-After`: too many password checks under way). The admin side has one more:
`bad_quran_file` (400), for an uploaded file that fails its check. An answer never holds a stack
trace or an inside message.

`wrong_key` is the answer to a wrong `authKey` in a password change or an account deletion. It is a
403 and not a 401 so the app does not take it for a dead token.

Limits: 10 sign-in or sign-up tries per address per 10 minutes and 5 per email per 10 minutes
(the password check of a password change or an account deletion counts as a try too),
1 pulse per address per day and platform (counted in memory only), bodies of 1.5 MB at most
(64 KB for every route but `PUT /api/v1/backup`; on the admin side the Quran text file may be 4 MB). "Per day" for a pulse is the reported `day`: one
address can report each day once per platform, also if it tries again on a later day.
An account keeps at most 10 sessions (the oldest ends); a session lasts 90 days, counted in whole days.

`GET /delete-account` on the app host is a small page where a person signs in and erases the
account without the app (the stores ask for a web link). It derives the auth key in the browser
exactly as the app does. A disabled account cannot sign in, so it cannot be erased there; an admin
erases it from the dashboard.

## Key derivation (shared by the app, the delete page and the tests)

```
master   = PBKDF2-HMAC-SHA256(password, salt = "wirdi:" + lowercase(email) + ":" + saltHex, 600000 rounds, 32 bytes)
authKey  = HMAC-SHA256(master, "wirdi-auth-v1")      -> sent to the server as hex
backupKey= HMAC-SHA256(master, "wirdi-backup-v1")    -> stays on the device, AES-256-GCM key
```

The password is taken as UTF-8 after Unicode normalisation NFC, so an accent typed on two different
keyboards gives the same keys. `saltHex` is the 32 hex characters the server gives for the email.

`server/src/kdf.js` exports this for Node; `server/public/kdf.js` is the same for browsers (WebCrypto).
Both export `deriveKeys(password, email, saltHex)` giving `{ authKey, backupKey }`; the tests check
that they agree and pin one known answer. The browser file also has `newSalt()`, and
`sealBackup(backupKey, bytes)` / `openBackup(backupKey, sealed)`: AES-256-GCM, stored as one format
byte (1), the 12-byte nonce, then the encrypted bytes. The server does not care about that format.

## Admin (`/admin/api`, on the admin host only)

Admins sign in with email and password (scrypt hash on the server) and get a session cookie
(`__Secure-wirdi_admin`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/admin/api`). A session lasts
12 hours after its last use and never more than 7 days. Every change is written to an audit log.
No admin exists until one is made on the server with the command line:

```
node server/src/cli.js admin:create <email>   # password typed twice, not shown; at least 12 characters
node server/src/cli.js admin:list
node server/src/cli.js admin:remove <email>   # also ends that admin's sessions
```

Without a terminal, `admin:create` reads the password from the environment variable `WIRDI_ADMIN_PASSWORD`.

| Method and path | Answer |
|---|---|
| `POST /admin/api/login` `{ email, password }` | `204` and the cookie |
| `POST /admin/api/logout` | `204` |
| `GET /admin/api/me` | `{ email }` |
| `GET /admin/api/overview` | accounts in total, new per day (30 days), seen in the last 7 and 30 days, by language and platform, backups (count, bytes), and the pulse totals per day (30 days): reports, prayers, pages, adhkar |
| `GET /admin/api/accounts?q=&status=&page=` | 50 per page: `id, email, createdDay, lastSeenDay, lang, platform, status, hasBackup` |
| `PATCH /admin/api/accounts/:id` `{ status: "active" or "disabled" }` | the account; a disabled account cannot sign in and its sessions end |
| `DELETE /admin/api/accounts/:id` | `204`; erases the account, its backup and its shared progress |
| `GET /admin/api/audit?page=` | who did what and when |

- The overview is `{ today, accounts: { total, active, disabled }, newPerDay: [{ day, count }],
  seen: { last7, last30 }, byLang, byPlatform, backups: { count, bytes }, sharing, pulseMinReports,
  pulse: [{ day, reports, prayers, pages, adhkar }] }`. `sharing` is `true` or `false` and mirrors
  `ALLOW_SHARING`; while it is `false` the overview page says that sharing is switched off.
- **Small numbers stay hidden.** A day's `prayers`, `pages` and `adhkar` are `null` while fewer than
  5 phones reported that day (`pulseMinReports`); `reports` is always given. A sum of one or two
  reports would be close to one person's day. The number is `PULSE_MIN_REPORTS` in `src/admin.js`.
- The account list and the audit log are `{ items, page, pages, total, pageSize }`. `q` matches a part
  of the email, or a whole account id. An audit item is `{ id, at, admin, action, targetId }`, newest
  first; the actions are `login`, `login.failed` (for a real admin's address only), `logout`,
  `account.view`, `account.disable`, `account.enable`, `account.delete`, `admin.create` and `admin.remove`,
  and the five `content.` actions listed further down. A deleted account is named in the log by its
  id only; for a fact, `targetId` is the number of the fact.
- Admin sign-in has the same limits as the app's: 10 tries per address and 5 per email in 10 minutes.
- The admin API answers no other web origin (no CORS at all), and refuses a change whose `Origin` or
  `Sec-Fetch-Site` header shows that it came from another site.

For a person who does not share, the dashboard cannot show what they pray or read: the server does
not have it. The overview page says so in plain words, and says what is held for a person who shares.

### One person's progress (admin)

| Method and path | Answer |
|---|---|
| `GET /admin/api/accounts` | each item also has `sharing` (true or false) and, for sharing accounts, `streak` and `last7: { prayers, onTime, pages, adhkar, days }` (sums over the last 7 days and how many of them have a row) |
| `GET /admin/api/accounts/:id` | `{ account, progress }`: the account as in the list, and for a sharing account `progress = { consentDay, streak, updatedDay, days: [ { day, prayers, onTime, pages, adhkar, tasbih } ] }` with the last 60 days, oldest first; `progress` is `null` when the person does not share. Each call writes an audit row `account.view` |

- "The last 7 days" and "the last 60 days" end with the server's UTC day. A row a phone sent for
  tomorrow is counted from tomorrow on.
- `days` holds only the days that have a row: a day for which the phone sent nothing is left out,
  not filled with zeros. `last7.days` counts the rows in the same way.
- `consentDay` is the day the person agreed to share. `updatedDay` is the latest day on which the
  phone sent a row, or `null` when it has sent none yet.
- An account that does not share has `sharing: false` and neither `streak` nor `last7`; the progress
  table is not read for it. The answer to `PATCH /admin/api/accounts/:id` has the shape of a list item.
- `account.view` is written for every account that is found, also one that does not share. A `404`
  (no such account) and a `401` write nothing, because nothing was shown.

The dashboard's account list shows who shares, the streak and the sums of the last 7 days; a press on
an email address opens the account page (`#/accounts/<id>`). That page shows these numbers as a small
table and bar charts (prayers per day, Quran pages per day), says since which day the person shares,
and says plainly when a person does not share.

## Content the owner manages (Quran text, daily facts)

The owner adds two things himself in the dashboard, and the app takes them from the server:

- **The Quran text.** One file: the Tanzil Project's Uthmani text in its "Text (with aya numbers)"
  form (`sura|aya|text` lines, then the project's notice in `#` lines). The owner downloads it from the
  Tanzil site, where he accepts its terms, and uploads it unchanged. The server checks it and stores
  the bytes exactly as uploaded, because those terms allow verbatim copies only. It is never edited,
  trimmed or re-encoded here. The app shows the credit and the notice that come with it.
- **Daily facts.** Short texts about the religion that the owner writes or pastes, each with its
  source. The app shows one a day. Religious texts should be checked by someone qualified before they
  are published; the dashboard says so next to the form, and a fact cannot be saved without a source.

### For the app (`/api/v1`, on the app host, no sign-in, nothing about the caller is stored)

| Method and path | Answer |
|---|---|
| `GET /api/v1/content` | `{ quran: { version, sha256, bytes } or null, facts: { version, count }, signup: true or false, sharing: true or false }`. Small; the app asks at most once a day, and again when the Account page opens. `signup` and `sharing` mirror `ALLOW_SIGNUP` and `ALLOW_SHARING`, so the app only offers what the server accepts |
| `GET /api/v1/content/quran` | the stored file, `text/plain; charset=utf-8`, with `ETag` (the sha256) and `Cache-Control: public, max-age=86400`; `304` on a matching `If-None-Match`; `404` when none is uploaded |
| `GET /api/v1/content/facts` | `{ version, facts: [ { id, ar, fr, en, source } ] }`, published facts only, oldest first, with `ETag`; a missing language is an empty string |

`version` of the Quran text goes up by one on each upload; `version` of the facts goes up on every
change to a published fact (publish, unpublish, edit, delete). CORS for these three is the same as
for the rest of the app API.

- No token is read on these three routes: the answer is the same with a good token, a bad one or
  none, and the account's last-seen day is not touched.
- `quran` is `null` and `facts` is `{ version: 0, count: 0 }` until the owner adds something.
  `count` is the number of published facts. `bytes` is the size of the file.
- The Quran file is sent byte for byte as it was uploaded (a byte-order mark and `\r\n` line endings
  included, when the upload had them). Its `ETag` is the sha256 in double quotes. A `304` carries
  the same `ETag` and `Cache-Control` and no body.
- The Quran `version` is never used twice: the same file uploaded again gets the next number, and so
  does the first upload after a delete. A refused upload uses up no number.
- The facts `version` goes up when a fact is added as published, when a published fact is edited,
  unpublished or deleted, and when a draft is published. Adding, editing or deleting a draft leaves
  it as it is, because the app's list did not change.
- The facts answer has `Cache-Control: no-cache` (a copy may be kept, but it is checked each time,
  so a fact that was taken back goes away at once) and an `ETag` made from its content; `304` on a
  matching `If-None-Match`. `GET /api/v1/content` itself is `no-store`.
- The preflight of the app API allows the headers `Authorization` and `Content-Type` only, as
  before. A page on another origin (the phone app) that sets `If-None-Match` by hand would need a
  preflight that is refused; it can leave conditional requests to the browser's own cache, or
  compare `version` and `sha256` from `GET /api/v1/content` with what it holds.

### For the owner (`/admin/api`, on the admin host, admin session required, each change audited)

| Method and path | Body | Answer |
|---|---|---|
| `GET /admin/api/content` | | `{ quran: { version, sha256, bytes, uploadedDay, ayahs, notice } or null, facts: { total, published, drafts, version } }` |
| `PUT /admin/api/content/quran` | the file itself (`Content-Type: text/plain`, at most 4 MB) | the same `quran` object; `400 bad_quran_file` with a plain `message` saying what is wrong |
| `DELETE /admin/api/content/quran` | | `204` |
| `GET /admin/api/content/facts?status=&page=` | | 50 per page: `{ id, status, ar, fr, en, source, createdDay, updatedDay }` |
| `POST /admin/api/content/facts` | `{ ar?, fr?, en?, source, status }` | `201` and the fact |
| `PATCH /admin/api/content/facts/:id` | any of the same fields | the fact |
| `DELETE /admin/api/content/facts/:id` | | `204` |

The Quran file check: valid UTF-8; exactly 6,236 `sura|aya|text` lines; suras 1 to 114 in order,
each with its right number of ayahs in order (the counts are in `src/quran-counts.js`, generated from
the app's own index, not typed by hand); no empty text; at least one `#` notice line that names
Tanzil. A file that fails is not stored. `ayahs` in the answer is 6236; `notice` is the file's own
`#` lines, so the owner sees what he uploaded.

- Every line of the file must be an ayah line in its place, a line that starts with `#`, or an empty
  line. Anything else (a line someone added, a line twice, a 6,237th ayah line, numbers written as
  `01|01|`) is refused. The check only reads: a byte-order mark at the very start and a `\r` before a
  line break are stepped over while reading and stay in the stored bytes.
- The `message` of `bad_quran_file` names a line number and the sura and aya that were expected. It
  never repeats the text of a line.
- `notice` is a list of texts, one for each `#` line, as written in the file (without the line
  ending). It is read from the stored bytes each time. `uploadedDay` is a day (`YYYY-MM-DD`).
- A file over 4 MB is `413 too_large`; a body that is not labelled `text/plain` is `415`; neither
  is stored. Only one file is kept: an upload that passes takes the place of the one before.
- `DELETE /admin/api/content/quran` answers `404` when no file is stored, and then writes no audit row.

A fact: `status` is `draft` or `published`; `source` is required (3 to 300 characters); at least
one of `ar`, `fr`, `en` is required; each text is at most 700 characters; plain text only (the
dashboard and the app show it as text, never as HTML). At most 2,000 facts.

- The list is `{ items, page, pages, total, pageSize }`, newest first. `status` is empty, `draft` or
  `published`; anything else is a `400`. `createdDay` and `updatedDay` are days.
- `status` must be sent when a fact is added. Spaces at both ends of a text or a source are dropped
  and `\r\n` becomes `\n`. A text may have line breaks and tabs, a source is one line; any other
  control character is a `400`, and so is a value that is not text. Characters are counted as
  Unicode code points. HTML in a text is not removed: it is kept and shown as the text it is.
- `PATCH` changes the fields that are sent and leaves the others. A change that would leave the fact
  without a text in any language is a `400`. A `PATCH` that changes nothing answers the fact as it
  is, writes no audit row and moves no version. Publishing and unpublishing are a `PATCH` of `status`.
- A fact's `id` is a whole number that is never used again after a delete. An unknown id is a `404`.
- Adding a fact when 2,000 are stored is `409 conflict`.

Audit actions: `content.quran.upload`, `content.quran.delete`, `content.fact.create`,
`content.fact.update`, `content.fact.delete` (with the fact id, never its text).

The dashboard's Content page (`#/content`) has a card for the Quran text (what is stored: the day,
the size, the 6,236 ayahs, the file's own notice; a file chooser with Upload, the server's sentence
when a file is refused, and Delete, which asks for the word "delete" to be typed) and the facts: a
form to add or change one (three boxes, the Arabic one right-to-left, the source, the status) and
the list, with Publish, Unpublish and Delete, each after a confirmation. The file is sent to the
server as it is; the dashboard never reads it as text.

## On every answer

`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a
`Content-Security-Policy`: `default-src 'none'` on data answers; on pages `default-src 'self'` with
`frame-ancestors 'none'` and no inline script (the server's own pages keep every script and style in
files). The pages of the built app may also load fonts and pictures written as `data:` addresses,
because the app keeps its fonts inside its style sheet. A page with an inline script, such as the
one-file preview `wirdi.html`, will not run from this server.

The policy of the built app's pages is, in full:
`default-src 'self'; font-src 'self' data:; img-src 'self' data:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`.
It names no `worker-src`, `script-src`, `manifest-src` or `connect-src`, so those fall back to
`default-src 'self'`: a page may register a service worker from its own origin, load its own
manifest and call its own `/api`. The built app's script files (`.js`, `.mjs`) are sent with this
same policy, because a service worker lives by the policy that came with its own file, not by the
page's: with `default-src 'none'` on the file it could be registered but could fetch nothing. Every
other file, and the server's own scripts, keep `default-src 'none'`.

Files are served from inside their folder only: an address that climbs out (`..`), names a hidden
file (except `.well-known`) or follows a link to outside is a `404`. On the app host, an address
without a file extension that matches no file gets the app's `index.html`.

A file ending in `.apk` (the Android package the site offers) is served as
`application/vnd.android.package-archive` with `Content-Disposition: attachment`, so a browser saves
it; a `.webmanifest` is served as `application/manifest+json`. Every file is sent as it is on disk.

## Deploy

`Dockerfile` builds an image with the server and the built web app. `docker-compose.yml` runs it
with a volume for the data. Point both host names at the server and let the reverse proxy
(Caddy, Nginx, Traefik) add HTTPS and pass the `Host` header through.
The proxy has to let request bodies of 4 MB through, or the Quran text file cannot be uploaded from
the dashboard (Nginx stops at 1 MB unless told otherwise: `client_max_body_size 5m;`).
`ALLOW_SHARING` is written as `"0"` in the compose file; it is the owner who changes it.

The build context is the repository root, so that `dist/web` can be copied into the image when it
exists (run `npm run build` first; without it the image still works and shows a one-line page):

```
docker build -f server/Dockerfile -t wirdi-server .
docker compose -f server/docker-compose.yml up -d --build
docker compose -f server/docker-compose.yml exec wirdi node server/src/cli.js admin:create you@example.com
```

`server/Dockerfile.dockerignore` is the ignore file Docker reads for that build (it is named after
the Dockerfile). `server/.dockerignore` is not read by that build; it is there for tools that only
look for a file of that name.
The image runs as the user `node`, keeps the database in the volume `/data`, and listens on 8787,
which the compose file opens to the same machine only. Back up the volume: it is the only state.
