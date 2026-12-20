#!/usr/bin/env bash
# Installs the test app on the emulator, starts it, and saves pictures and the phone's log.
# A crash at start, or a blank screen, shows up here before anyone installs the file.
set -u
APP=ma.brandhub.wirdi.test
mkdir -p smoke
APK=$(ls apk/*.apk | head -1)
echo "Installing $APK"
adb install -r "$APK" || { echo "install failed"; exit 1; }
adb logcat -c
adb shell am start -W -n "$APP/ma.brandhub.wirdi.MainActivity" | tee smoke/start.txt
sleep 12
adb exec-out screencap -p > smoke/01-first-start.png
adb shell dumpsys package "$APP" | grep -E "versionName|versionCode|granted=|android.permission" | sort -u > smoke/package.txt
# Screen size, to tap by position: the three language buttons sit in the lower half.
SIZE=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1)
W=${SIZE%x*}; H=${SIZE#*x}
echo "screen $W x $H" | tee -a smoke/start.txt
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml smoke/01-first-start.xml >/dev/null 2>&1
# Tap the last language button (English) by reading its place from the screen description, if it is there.
node tools/emulator-tap.mjs smoke/01-first-start.xml "English" && sleep 3
adb exec-out screencap -p > smoke/02-place.png
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml smoke/02-place.xml >/dev/null 2>&1
node tools/emulator-tap.mjs smoke/02-place.xml "Continue" && sleep 3
adb exec-out screencap -p > smoke/03-ready.png
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml smoke/03-ready.xml >/dev/null 2>&1
node tools/emulator-tap.mjs smoke/03-ready.xml "Start" && sleep 4
adb exec-out screencap -p > smoke/04-today.png
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml smoke/04-today.xml >/dev/null 2>&1
adb logcat -d -v time > smoke/logcat-all.txt
grep -E "Capacitor|chromium|AndroidRuntime|FATAL|wirdi" smoke/logcat-all.txt | tail -400 > smoke/logcat.txt
rm -f smoke/logcat-all.txt
if grep -q "FATAL EXCEPTION" smoke/logcat.txt; then echo "The app crashed. See smoke/logcat.txt"; exit 1; fi
if ! adb shell pidof "$APP" >/dev/null; then echo "The app is not running after start."; exit 1; fi
echo "The app started and stayed up."
