#!/usr/bin/env bash
# Installs the test app on the emulator, starts it, then lets tools/emulator-drive.mjs walk through it.
# A crash at start, a blank screen or reminders that never reach Android show up here before anyone
# installs the file on a phone.
set -u
APP=ma.brandhub.wirdi.test
mkdir -p smoke
rm -f smoke/*.png smoke/*.xml

# The emulator on a small build machine is slow: let the home screen settle, and never let a
# "isn't responding" window of another app cover ours.
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure location_mode 3
sleep 25

APK=$(ls apk/*.apk | head -1)
echo "Installing $APK"
adb install -r "$APK" || { echo "install failed"; exit 1; }
# The two permission questions are answered here, so the test reaches what lies behind them.
adb shell pm grant "$APP" android.permission.POST_NOTIFICATIONS
adb shell pm grant "$APP" android.permission.ACCESS_COARSE_LOCATION
# Marrakesh, as longitude then latitude.
adb emu geo fix -7.9811 31.6295 || true

adb logcat -c
adb shell am start -W -n "$APP/ma.brandhub.wirdi.MainActivity" | tee smoke/start.txt
sleep 12
adb shell dumpsys package "$APP" | grep -E "versionName|versionCode|granted=|android.permission" | sort -u > smoke/package.txt
adb shell wm size | tee -a smoke/start.txt

node tools/emulator-drive.mjs
DRIVE=$?

adb logcat -d -v time > smoke/logcat-all.txt
grep -E "Capacitor|chromium|AndroidRuntime|FATAL|wirdi" smoke/logcat-all.txt | tail -500 > smoke/logcat.txt
rm -f smoke/logcat-all.txt
if grep -q "FATAL EXCEPTION" smoke/logcat.txt; then echo "The app crashed. See smoke/logcat.txt"; exit 1; fi
if ! adb shell pidof "$APP" >/dev/null; then echo "The app is not running at the end."; exit 1; fi
if [ "$DRIVE" -ne 0 ]; then echo "A check failed. See smoke/report.txt"; cat smoke/report.txt; exit 1; fi
echo "The app started, every check passed."
