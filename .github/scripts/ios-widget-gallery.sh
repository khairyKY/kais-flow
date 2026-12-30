#!/usr/bin/env bash
# Run in app/: draws every iPhone widget in the simulator, day and night, into shots/widgets/.
set -euo pipefail
mkdir -p shots/widgets
gem list -i xcodeproj > /dev/null || gem install --no-document xcodeproj
udid="$(xcrun simctl list devices available -j | python3 -c '
import json, sys
phones = [d for ds in json.load(sys.stdin)["devices"].values() for d in ds if d["name"].startswith("iPhone")]
print(next((d for d in phones if d["name"].endswith("Plus")), phones[0])["udid"])')"
xcrun simctl boot "$udid" &
ruby ../.github/scripts/ios-widgets.rb gallery
xcodebuild -project ios-gallery/Gallery.xcodeproj -target Gallery -configuration Debug -sdk iphonesimulator -arch arm64 \
  SYMROOT="$RUNNER_TEMP/gallery" CODE_SIGNING_ALLOWED=NO -quiet build
wait
xcrun simctl bootstatus "$udid" > /dev/null
xcrun simctl install "$udid" "$RUNNER_TEMP/gallery/Debug-iphonesimulator/Gallery.app"
xcrun simctl launch "$udid" com.kaisflow.gallery
docs="$(xcrun simctl get_app_container "$udid" com.kaisflow.gallery data)/Documents"
for _ in $(seq 1 120); do [ -f "$docs/done.txt" ] && break; sleep 1; done
cp "$docs"/* shots/widgets/ || true
cat "$docs/done.txt"
python3 -c 'import sys; a, b = open(sys.argv[1]).read().split(" of "); sys.exit(a != b)' "$docs/done.txt"
