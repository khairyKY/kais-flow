#!/usr/bin/env bash
# Installs the simulator build, opens it and leaves day + night pictures and the web view's console in shots/.
set -euo pipefail
id=com.kaisflow.garden
mkdir -p shots
udid="$(xcrun simctl list devices available -j | python3 -c '
import json, sys
phones = [d for ds in json.load(sys.stdin)["devices"].values() for d in ds if d["name"].startswith("iPhone")]
print(next((d for d in phones if d["name"].endswith("Plus")), phones[0])["udid"])')"
xcrun simctl list devices | grep "$udid"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" > /dev/null
xcrun simctl install "$udid" "$1"
xcrun simctl launch --console-pty "$udid" "$id" > shots/console.txt 2>&1 &
sleep 120 # a cold simulator took over 40 s to show the page
xcrun simctl io "$udid" screenshot shots/1-day.png
xcrun simctl ui "$udid" appearance dark
sleep 6
xcrun simctl io "$udid" screenshot shots/2-night.png
tail -60 shots/console.txt
xcrun simctl spawn "$udid" launchctl list | grep "$id" || { echo 'FAIL: the app is not running'; exit 1; }
if grep -qE 'JS Eval error|Uncaught|SecurityError' shots/console.txt; then echo 'FAIL: the page threw'; exit 1; fi
