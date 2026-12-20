# Wirdi

A free daily companion app for Muslims: prayer times for where you are, morning and evening adhkar,
the Quran to read, a fact of the day, a tasbih counter, the Qibla, travel mode, and reminders. Arabic,
French and English. No ads and no tracking.

The Quran text and the daily facts are the owner's to manage: he uploads the text and writes the facts
in the admin dashboard, and the app takes them from the server (`server/`). About once a day, when it is
opened, the app asks the server whether there is a Quran text or new daily facts, also without an
account. That request carries no sign-in and nothing about the person, and the server stores nothing
about who asked. What the person logs never goes with it.

An account is optional. Without one, nothing the person logs leaves the phone. With one, the server keeps
an encrypted backup it cannot read, for moving to a new phone, and, only where the server offers it and
the person agreed, five numbers a day and the streak, which the Wirdi team can see. The person can stop
sharing or delete the account in the app at any time.

Built by BrandHub.ma, by Yahya Houssini.

## What is in this repository

| Folder | What it holds |
|---|---|
| `src/` | The app. Plain JavaScript modules: Preact for the screens, `adhan` for prayer times. |
| `src/i18n/` | Every screen text, one file per language (`en.js` is the source). |
| `src/content/` | Adhkar (from Hisn al-Muslim) with French and Arabic overlays, the offline city list, and what the app takes from the server and keeps on the device (`remote.js`, `device.js`): the Quran text and the daily facts. |
| `src/lib/` | Dates, prayer times, places, travel rules, summaries. No screen code. |
| `src/account/` | The server client, and the optional account: the sign-in kept on the phone, backup, shared progress, the quiet upkeep. |
| `src/shell/` | The phone shell (Capacitor): reminders, position, storage, sharing. |
| `android/` | The Android project. `npx cap sync android` copies the app into it. |
| `server/` | The account server and the admin dashboard. It has its own README. |
| `test/` | Checks for the logic, a render of every screen in three languages, and the account and the content against the real server. |
| `tools/` | Build, tests, the button walk-through, screen pictures, emulator start test. |

## Commands

Node 24 or later.

```bash
npm ci
npm test                 # logic and screen checks
npm run build            # web build in dist/web
npm run walk             # presses every button in a simulated browser, three languages
npm run build:preview    # one self-contained page, dist/web/wirdi.html
npm run android:sync     # build for the phone shell and copy it into android/
cd android && ./gradlew assembleDebug   # the Android test app (needs JDK 21 and the Android SDK)
```

Every push to `main` runs the **Build** workflow: the checks, pictures of every screen in a real browser,
the Android test app, and a start test on an emulated phone. The results are kept on the `build-output`
branch (`shots/`, `apk/`, `smoke/`).

## Builds

`tools/build.mjs --target=` chooses what the build contains:

- `web`: the installable web version.
- `direct`: the Android file offered for direct download. Has the Support page.
- `play`: Google Play. No Support page (Google's payment rules).
- `appstore`: the App Store. No Support page (Apple's payment rules).

`--api=https://…` sets the address of the Wirdi server (default `https://wirdi.brandhubos.cloud`).
`--preview` builds a page for a hosted preview, where the network is closed: it has no Account page and
asks the server for nothing.

The Android app asks for the `INTERNET` permission for two things. About once a day it asks the Wirdi
server whether there is a Quran text or new daily facts; that request carries nothing about the person.
And the optional account: the key that opens the backup is made on the phone from the password, and
neither the password nor that key is ever sent.

The test app has the id `ma.brandhub.wirdi.test`, so it sits beside the store app on the same phone.
It is signed with the public test key in `android/keys/`. The release key is not in this repository.

## What the app takes from the server

`src/content/remote.js` asks `GET /api/v1/content` when the app opens or comes back to the front, at most
once every 24 hours, and again when the Account page opens. A failure is silent and is tried again at an
opening an hour later. A page opened from a file (`dist/web/wirdi.html` in a browser) asks nothing: the
server answers the app's own addresses only.

- **The Quran text.** A build with `public/quran/quran-uthmani.txt` ships that file and reads it. A build
  without it downloads the owner's file from the server, checks it with the reader's own rule (every ayah
  there, once) and against the hash the server names, and only then keeps it in IndexedDB, byte for byte
  as it came: the Tanzil Project's terms allow exact copies only. The Quran tab then appears by itself, without a new install. A newer upload
  replaces the kept copy; a text that fails the check is not kept. Where there is no IndexedDB the text is
  held in memory until the app is closed.
- **The daily facts.** The published facts are kept in the same place. Today shows one a day under the
  dhikr of the day, in the person's language when the fact has it, and a reminder can bring it
  (Settings, 16:00 by default). Facts are plain text and are drawn as text only.
- **What the server offers.** The same answer says whether new accounts are open and whether sharing
  progress is offered (`ALLOW_SIGNUP` and `ALLOW_SHARING` of the server). The Account page follows it:
  while sharing is closed, nobody is asked to agree to it and nothing about it is sent.

## Religious content

- The Quran text: the Tanzil Project's Uthmani text, uploaded by the owner and shown unchanged, with the
  notice that comes with the file on the Sources page. No Quran text is in this repository; the tests and
  the layout check use a made-up stand-in that says so.
- The daily facts are written by the owner, each with its source, and should be checked by someone
  qualified before they are published.
- Arabic adhkar texts: Hisn al-Muslim, checked against a second copy; weak or disputed narrations are marked.
- Meanings in English, French and Arabic are plain-language summaries and **still need a scholar's review**.
- Travel rules for the four schools are a **draft, not yet reviewed**. The app says so on that screen.
- Prayer times are calculated on the phone. Morocco uses 19 degrees for Fajr and 17 for Isha, to be
  checked against the ministry's timetable.
- The app is a reference, not a fatwa.

## Not done yet

The iPhone project, the worship guides, the store listings.
