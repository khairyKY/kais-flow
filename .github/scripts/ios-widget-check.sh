#!/usr/bin/env bash
# Run in app/: type-checks the widget code by itself, in seconds and with readable errors (inside xcodebuild a bad
# file can take the whole build system down without a word). Each file on its own too when the lot fails or hangs.
set -uo pipefail
xcrun swiftc native/ios/Shared/Round.swift native/ios/check/main.swift -o "$RUNNER_TEMP/round-check" &&
  "$RUNNER_TEMP/round-check" || exit 1

files=(native/ios/Shared/*.swift native/ios/Widgets/*.swift)
sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
check() { # <seconds> <args…>
  local limit="$1"; shift
  perl -e 'alarm shift; exec @ARGV' "$limit" xcrun swiftc -frontend -typecheck -sdk "$sdk" -target arm64-apple-ios17.0-simulator \
    -swift-version 5 -D DEBUG -module-name KfWidgets -enable-objc-interop -warn-long-expression-type-checking=700 -parse-as-library "$@"
}
check 240 "${files[@]}" && exit 0 # a cold Mac spends over a minute loading the SDK first
echo "::group::file by file"
for f in "${files[@]}"; do
  others=(); for o in "${files[@]}"; do [ "$o" = "$f" ] || others+=("$o"); done
  ( start=$SECONDS; out="$(check 45 -primary-file "$f" "${others[@]}" 2>&1)"; code=$?; printf '== %s: exit %s, %ss\n%s\n' "$f" "$code" "$((SECONDS - start))" "$(tail -40 <<< "$out")" ) &
done
wait
exit 1
