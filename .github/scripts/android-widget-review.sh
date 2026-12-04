#!/usr/bin/env bash
set -euo pipefail
pkg=com.kaisflow.garden
# Disposable emulator only: the debug fixture replaces the signed test APK after its smoke test.
adb uninstall "$pkg"
adb install widget-review/app-debug.apk
adb logcat -c
adb shell am start -W -n "$pkg/.widgets.WidgetGallery" --es only herday
for n in $(seq 1 30); do
  adb logcat -d -s KfGallery:I > shots/widget-review.txt
  grep -q 'done ok=' shots/widget-review.txt && break
  sleep 1
done
cat shots/widget-review.txt
grep -q 'done ok=12 failed=0' shots/widget-review.txt
adb pull "/sdcard/Android/data/$pkg/files/widgets" shots/herday-widgets
