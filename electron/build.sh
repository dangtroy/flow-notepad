#!/bin/sh
# Builds Flow.app for this Mac. It is signed for this machine only, which is
# fine for your own use; sharing it needs an Apple Developer ID and notarizing.
# Pass --install to also copy it into /Applications.
set -e
cd "$(dirname "$0")/.."

APP="$(node electron/package.mjs | tail -1)/Flow.app"
codesign --force --deep --sign - "$APP"
echo "Built $APP"

if [ "$1" = "--install" ]; then
  osascript -e 'tell application "Flow" to quit' >/dev/null 2>&1 || true
  rm -rf /Applications/Flow.app
  cp -R "$APP" /Applications/Flow.app
  echo "Installed /Applications/Flow.app"
fi
