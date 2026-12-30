#!/usr/bin/env bash
# Run in app/ after ios-smoke.sh: a widget placed on the booted simulator's Home Screen, its pictures in shots/home/.
set -euo pipefail
udid="$(xcrun simctl list devices booted -j | python3 -c 'import json, sys; print([d for ds in json.load(sys.stdin)["devices"].values() for d in ds][0]["udid"])')"
xcrun simctl ui "$udid" appearance light
code=0
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination "id=$udid" -derivedDataPath "$RUNNER_TEMP/sim" \
  -resultBundlePath "$RUNNER_TEMP/home.xcresult" CODE_SIGN_IDENTITY=- test-without-building || code=$?
xcrun xcresulttool export attachments --path "$RUNNER_TEMP/home.xcresult" --output-path shots/home || true
exit "$code"
