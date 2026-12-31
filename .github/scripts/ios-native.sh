#!/usr/bin/env bash
# Run in app/ after `npx cap add ios`: our icon, a plain launch screen, the permissions and the version.
set -euo pipefail
version="$1"
app=ios/App/App
plist="$app/Info.plist"
set_plist() { /usr/libexec/PlistBuddy -c "Delete :$1" "$plist" 2>/dev/null || true; /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$plist"; }

# iOS refuses an icon with transparency; the launch screen is the page's own paper, no logo.
VERSION="$version" node - <<'JS'
const sharp = require('sharp'), fs = require('fs')
const paper = '#EFE9DB', assets = 'ios/App/App/Assets.xcassets'
const icon = `${assets}/AppIcon.appiconset/AppIcon-512@2x.png`
const splash = `${assets}/Splash.imageset`
if (!fs.existsSync(icon)) throw new Error('the icon slot moved in the Capacitor template')
;(async () => {
  await sharp('src-tauri/icons/ios/AppIcon-512@2x.png').resize(1024, 1024).flatten({ background: paper }).png().toFile(icon)
  for (const f of fs.readdirSync(splash).filter((f) => f.endsWith('.png')))
    await sharp({ create: { width: 2732, height: 2732, channels: 3, background: paper } }).png().toFile(`${splash}/${f}`)
})().catch((e) => { console.error(e); process.exit(1) })
JS

set_plist NSMicrophoneUsageDescription string "Kai’s Flow records only while you use voice capture."
set_plist NSCameraUsageDescription string "Kai’s Flow uses the camera when you add a photo or capture a page."
set_plist NSPhotoLibraryUsageDescription string "Kai’s Flow reads only the photos you pick."
set_plist NSPhotoLibraryAddUsageDescription string "Kai’s Flow saves a photo only when you ask it to."
set_plist NSSupportsLiveActivities bool true
set_plist NSAlarmKitUsageDescription string "Kai’s Flow rings only for the alarms you ask for."
set_plist KfIslandTest bool true # Remove when the full version lands.
sed -i '' -E "s/MARKETING_VERSION = [^;]+;/MARKETING_VERSION = $version;/" ios/App/App.xcodeproj/project.pbxproj
gem list -i xcodeproj > /dev/null || gem install --no-document xcodeproj
ruby ../.github/scripts/ios-widgets.rb app "$version" # the page bridge and the widget extension (native/ios/)
plutil -lint "$plist"
