# Wirdi

A free daily companion app for Muslims: prayer times for where you are, morning and evening adhkar,
a tasbih counter, the Qibla, travel mode, and reminders. Arabic, French and English. No ads, no account,
no tracking, and nothing leaves the phone.

Built by BrandHub.ma, by Yahya Houssini.

## What is in this repository

| Folder | What it holds |
|---|---|
| `src/` | The app. Plain JavaScript modules: Preact for the screens, `adhan` for prayer times. |
| `src/i18n/` | Every screen text, one file per language (`en.js` is the source). |
| `src/content/` | Adhkar (from Hisn al-Muslim) with French and Arabic overlays, and the offline city list. |
| `src/lib/` | Dates, prayer times, places, travel rules, summaries. No screen code. |
| `src/shell/` | The phone shell (Capacitor): reminders, position, storage, sharing. |
| `android/` | The Android project. `npx cap sync android` copies the app into it. |
| `test/` | Checks for the logic and a render of every screen in three languages. |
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

The test app has the id `ma.brandhub.wirdi.test`, so it sits beside the store app on the same phone.
It is signed with the public test key in `android/keys/`. The release key is not in this repository.

## Religious content

- Arabic adhkar texts: Hisn al-Muslim, checked against a second copy; weak or disputed narrations are marked.
- Meanings in English, French and Arabic are plain-language summaries and **still need a scholar's review**.
- Travel rules for the four schools are a **draft, not yet reviewed**. The app says so on that screen.
- Prayer times are calculated on the phone. Morocco uses 19 degrees for Fajr and 17 for Isha, to be
  checked against the ministry's timetable.
- The app is a reference, not a fatwa.

## Not done yet

The Quran reader, the iPhone project, the worship guides, the store listings.
