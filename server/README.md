# Wirdi server

Optional accounts for the Wirdi app, an encrypted backup the server cannot read, anonymous totals,
and the admin dashboard. One Node.js process, one SQLite file, no outside service needed.

- App and API: `https://wirdi.brandhubos.cloud`
- Admin dashboard: `https://admin.wirdi.brandhubos.cloud`

## What the server knows, and what it does not

| Kept on the server | Never sent to the server |
|---|---|
| Account email, password hash, creation day, last-seen day, language, platform, status | Which prayers, pages or adhkar a person logged |
| One encrypted backup per account (opaque bytes, encrypted on the phone) | The key of that backup |
| Daily totals from phones that opted in, with no account and no address kept | Location, place name, device identifiers |

The app works fully without an account. An account only adds backup and moving to a new phone.
Worship data stays on the phone; this is what keeps the app outside the "sensitive data" rules of
the stores and of data protection law as far as the research found (see the project research file
`05-accounts-and-dashboard.md`; a lawyer or the regulator has the last word).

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
| `POST /api/v1/accounts` | `{ email, authKey, salt, lang, platform, consent: true }` | `201 { token, account }`; `409` when the email exists |
| `POST /api/v1/sessions` | `{ email, authKey, platform }` | `{ token, account }`; `401` on a wrong pair, the same answer for an unknown email; `403 disabled` for a disabled account (only with the right key) |
| `DELETE /api/v1/sessions/current` | | `204` |
| `GET /api/v1/account` | | `{ account }` = `{ id, email, createdDay, lang, platform, backup: { version, bytes, at } or null }` |
| `PATCH /api/v1/account` | `{ lang? }` or `{ authKey, newAuthKey, newSalt }` | `{ account }`; a password change ends the other sessions (this one stays) |
| `DELETE /api/v1/account` | `{ authKey }` | `204`; the account, its backup and its sessions are erased at once |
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
- `day`: `YYYY-MM-DD`, within 2 days of the server's UTC day. `prayers` 0..5, `pages` 0..60,
  `adhkar` 0..12, whole numbers. `appVersion` is checked (a short version text) and not kept.
- Unknown fields are ignored. A body must be labelled `Content-Type: application/json` (`415` otherwise).

Errors are `{ error: "<code>", message }` with the codes `bad_request` (400, 415), `unauthorized` (401),
`disabled`, `signup_closed`, `wrong_key`, `forbidden` (403), `not_found` (404), `method_not_allowed` (405),
`conflict` (409), `too_large` (413), `rate_limited` (429, with `Retry-After`), `server_error` (500) and
`busy` (503, with `Retry-After`: too many password checks under way). An answer never holds a stack
trace or an inside message.

`wrong_key` is the answer to a wrong `authKey` in a password change or an account deletion. It is a
403 and not a 401 so the app does not take it for a dead token.

Limits: 10 sign-in or sign-up tries per address per 10 minutes and 5 per email per 10 minutes
(the password check of a password change or an account deletion counts as a try too),
1 pulse per address per day and platform (counted in memory only), bodies of 1.5 MB at most
(64 KB for every route but `PUT /api/v1/backup`). "Per day" for a pulse is the reported `day`: one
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
| `DELETE /admin/api/accounts/:id` | `204`; erases the account and its backup |
| `GET /admin/api/audit?page=` | who did what and when |

- The overview is `{ today, accounts: { total, active, disabled }, newPerDay: [{ day, count }],
  seen: { last7, last30 }, byLang, byPlatform, backups: { count, bytes }, pulseMinReports,
  pulse: [{ day, reports, prayers, pages, adhkar }] }`.
- **Small numbers stay hidden.** A day's `prayers`, `pages` and `adhkar` are `null` while fewer than
  5 phones reported that day (`pulseMinReports`); `reports` is always given. A sum of one or two
  reports would be close to one person's day. The number is `PULSE_MIN_REPORTS` in `src/admin.js`.
- The account list and the audit log are `{ items, page, pages, total, pageSize }`. `q` matches a part
  of the email, or a whole account id. An audit item is `{ id, at, admin, action, targetId }`, newest
  first; the actions are `login`, `login.failed` (for a real admin's address only), `logout`,
  `account.disable`, `account.enable`, `account.delete`, `admin.create` and `admin.remove`.
  A deleted account is named in the log by its id only.
- Admin sign-in has the same limits as the app's: 10 tries per address and 5 per email in 10 minutes.
- The admin API answers no other web origin (no CORS at all), and refuses a change whose `Origin` or
  `Sec-Fetch-Site` header shows that it came from another site.

The dashboard never shows what a person prays or reads: the server does not have it. The overview
page says so in plain words.

## On every answer

`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a
`Content-Security-Policy`: `default-src 'none'` on data answers; on pages `default-src 'self'` with
`frame-ancestors 'none'` and no inline script (the server's own pages keep every script and style in
files). The pages of the built app may also load fonts and pictures written as `data:` addresses,
because the app keeps its fonts inside its style sheet. A page with an inline script, such as the
one-file preview `wirdi.html`, will not run from this server.

Files are served from inside their folder only: an address that climbs out (`..`), names a hidden
file (except `.well-known`) or follows a link to outside is a `404`. On the app host, an address
without a file extension that matches no file gets the app's `index.html`.

## Deploy

`Dockerfile` builds an image with the server and the built web app. `docker-compose.yml` runs it
with a volume for the data. Point both host names at the server and let the reverse proxy
(Caddy, Nginx, Traefik) add HTTPS and pass the `Host` header through.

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
