#!/bin/zsh
set -eu
cd "${0:A:h}/.."
unset SDKROOT
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
mkdir -p .run
work="$(mktemp -d "$PWD/.run/macos-build.XXXXXX")"
trap 'rm -rf "$work"' EXIT
bundle="$work/Speakroom.app/Contents"
mkdir -p "$bundle/MacOS" "$bundle/Resources" "$work/AppIcon.iconset"
cp macos/Info.plist "$bundle/Info.plist"
plutil -insert SpeakroomProjectRoot -string "$PWD" "$bundle/Info.plist"
plutil -lint "$bundle/Info.plist"
xcrun swiftc -parse-as-library -O -target arm64-apple-macos14.0 -sdk "$SDKROOT" macos/*.swift -o "$bundle/MacOS/Speakroom"
for edge in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=""
    if (( scale == 2 )); then suffix="@2x"; fi
    pixels=$((edge * scale))
    sips -z "$pixels" "$pixels" public/art/milo.png --out "$work/AppIcon.iconset/icon_${edge}x${edge}${suffix}.png" >/dev/null
  done
done
iconutil -c icns "$work/AppIcon.iconset" -o "$bundle/Resources/AppIcon.icns"
codesign --force --sign - --timestamp=none "$work/Speakroom.app"
codesign --verify --deep --strict "$work/Speakroom.app"
if [[ -e Speakroom.app ]]; then
  [[ "$(plutil -extract CFBundleIdentifier raw Speakroom.app/Contents/Info.plist)" == "dev.speakroom.local" ]] || { echo "已有其他同名应用，已停止替换。"; exit 1; }
  mv Speakroom.app "$work/previous.app"
fi
mv "$work/Speakroom.app" .
echo "已生成 $PWD/Speakroom.app"
