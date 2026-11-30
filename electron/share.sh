#!/bin/sh
# Builds a universal Flow.app (Apple Silicon + Intel) and zips it for copying
# to another Mac. It is ad-hoc signed, so the first open there needs
# right-click > Open (or System Settings > Privacy & Security > Open Anyway).
set -e
cd "$(dirname "$0")/.."

APP="$(node electron/package.mjs universal | tail -1)/Flow.app"
codesign --force --deep --sign - "$APP"
ZIP="release/Flow-mac.zip"
rm -f "$ZIP"
# ditto keeps the bundle's signature and metadata intact, unlike plain zip.
ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"
echo "Built $ZIP"
