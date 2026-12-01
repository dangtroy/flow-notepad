// Packages Flow.app with only the desktop shell: the app itself is the
// published website, so none of the web source or dependencies are bundled.
import { packager } from "@electron/packager";

const [appPath] = await packager({
  dir: ".",
  name: "Flow",
  appVersion: "1.0.0",
  platform: "darwin",
  // "universal" runs natively on both Apple Silicon and Intel Macs.
  arch: process.argv[2] || process.arch,
  out: "release",
  overwrite: true,
  prune: false,
  asar: true,
  icon: "electron/icon.icns",
  appBundleId: "app.lovable.flow-notepad",
  protocols: [{ name: "Flow", schemes: ["flow-notepad"] }],
  // Menu-bar app: never shows in the Dock, even for a moment at launch.
  extendInfo: {
    LSUIElement: true,
    // macOS asks before the app can use the microphone (voice notes).
    NSMicrophoneUsageDescription: "Flow uses the microphone to turn voice notes into text.",
  },
  ignore: [
    /^\/(?!electron(\/|$)|package\.json$)/,
    /^\/electron\/(build\.sh|share\.sh|package\.mjs|icon\.icns)$/,
  ],
});

console.log(appPath);
