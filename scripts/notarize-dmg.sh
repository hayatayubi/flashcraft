#!/usr/bin/env bash
# Notarise and staple the finished DMG so it opens with no Gatekeeper warnings, even offline.
# electron-builder already signs and notarises the app inside it (see "build.mac" in package.json).
# Uses the notarytool keychain profile saved on this Mac; no passwords live in this repo.
set -euo pipefail

PROFILE="${APPLE_KEYCHAIN_PROFILE:-focuslist-notary}"
DMG="release/Flashcraft.dmg"

xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait
xcrun stapler staple "$DMG"
spctl -a -vv -t open --context context:primary-signature "$DMG"
echo "Notarised and stapled: $DMG"
