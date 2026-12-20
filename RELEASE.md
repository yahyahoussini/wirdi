# The public Android file and its signing key

Android installs an update only when it is signed with the same key as the app already on the phone.
That key is the owner's alone. It is never in this repository, and nobody else should hold a copy.

Until the key exists, the build makes only the **test app** (name ends in `.test`, signed with a test
key kept here). The test app sits beside the public app on a phone; its data does not move over by
itself (an account backup, or the backup file in Settings, carries it).

The public app's name on a phone is `ma.brandhub.wirdi`. It cannot change after the first people
install it, so settle it before sharing the public file.

## 1. Create the key, once

On a computer with Java installed:

```
keytool -genkeypair -v -keystore wirdi-release.keystore -alias wirdi -keyalg RSA -keysize 4096 -validity 10000
```

It asks for a password and a name. Keep the file and the password in two safe places. If either is
lost, the app can never be updated again under the same name.

## 2. Put it in the repository's secrets

On GitHub: the repository, **Settings**, **Secrets and variables**, **Actions**, **New repository
secret**. Four secrets:

| Name | Value |
|---|---|
| `WIRDI_KEYSTORE_BASE64` | the key file as text: `base64 -w0 wirdi-release.keystore` (on a Mac: `base64 -i wirdi-release.keystore`) |
| `WIRDI_KEYSTORE_PASSWORD` | the password you chose |
| `WIRDI_KEY_ALIAS` | `wirdi` |
| `WIRDI_KEY_PASSWORD` | the same password, unless you set another for the key |

## 3. Build

Run the build again (any change pushed to `main`, or **Re-run all jobs** on the last run). The job
"Android test app" then also makes the signed public file:

- as the build's download `android-public-app` (`wirdi.apk`);
- inside the site package, at `/download/wirdi.apk`, and the website's About page shows
  "Download for Android".

Install the new site package as in `DEPLOY.md`, "Updating".

## Later, for Google Play

Play asks for an app bundle and its own "Play App Signing". The same key can serve as the upload key.
A new personal developer account must first run a closed test (12 testers, 14 days).
