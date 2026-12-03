/**
 * Flow desktop app (macOS menu-bar app).
 *
 * A global hotkey summons a small scratch pad from anywhere. Enter saves the
 * note to the stream and the window vanishes; Esc or clicking away just hides
 * it and keeps the draft. The full stream opens in its own window on request.
 *
 * Both windows load the published Flow web app, so web deploys reach this app
 * without rebuilding it. Set FLOW_URL to try a local dev server (unpackaged only).
 *
 * CommonJS on purpose: package.json sets "type": "module", so a .js main
 * file would run as an ES module where __dirname is undefined.
 */
const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
} = require("electron");
const fs = require("fs");
const path = require("path");

const FLOW_URL = (!app.isPackaged && process.env.FLOW_URL) || "https://flow.dangtroy.workers.dev";
const FLOW_ORIGIN = new URL(FLOW_URL).origin;
const PROTOCOL = "flow-notepad";
// Shared by both windows: sign in once, stay signed in.
const SESSION_PARTITION = "persist:flow";

const HOTKEYS = [
  { accelerator: "Alt+Space", label: "⌥ Space" },
  { accelerator: "Control+Alt+Space", label: "⌃⌥ Space" },
  { accelerator: "Shift+Command+Space", label: "⇧⌘ Space" },
  { accelerator: "Control+Shift+Space", label: "⌃⇧ Space" },
];

const CAPTURE_WIDTH = 560;
const CAPTURE_HEIGHT = 220;
// Sign-in needs room that the scratch pad doesn't.
const SIGN_IN_HEIGHT = 640;

let captureWin = null;
let streamWin = null;
let tray = null;
let captureLoadFailed = false;
let pendingSignInUrl = null;
let settings = { hotkey: HOTKEYS[0].accelerator, loginItemConfigured: false };

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function loadSettings() {
  try {
    settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsPath(), "utf8")) };
  } catch {
    // First launch, or an unreadable file: the defaults are fine.
  }
}

function saveSettings() {
  try {
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  } catch (error) {
    console.error("Could not save settings", error);
  }
}

function isFlowUrl(url) {
  try {
    return new URL(url).origin === FLOW_ORIGIN;
  } catch {
    return false;
  }
}

function isExternalWebUrl(url) {
  return /^https?:\/\//i.test(url) || /^mailto:/i.test(url);
}

function isCaptureUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === FLOW_ORIGIN && parsed.pathname === "/capture";
  } catch {
    return false;
  }
}

/** Anything that isn't Flow itself opens in the user's real browser. */
function keepNavigationInsideFlow(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isFlowUrl(url)) return;
    event.preventDefault();
    if (isExternalWebUrl(url)) void shell.openExternal(url);
  });
}

function webPreferences() {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    preload: path.join(__dirname, "preload.cjs"),
    partition: SESSION_PARTITION,
  };
}

function captureBounds(height) {
  // Float centered near the top of the display the cursor is on.
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width } = display.workArea;
  const w = Math.min(CAPTURE_WIDTH, width - 48);
  return { x: Math.round(x + (width - w) / 2), y: y + 120, width: w, height };
}

function currentCaptureHeight() {
  if (!captureWin) return CAPTURE_HEIGHT;
  return isCaptureUrl(captureWin.webContents.getURL()) ? CAPTURE_HEIGHT : SIGN_IN_HEIGHT;
}

function createCaptureWindow() {
  captureWin = new BrowserWindow({
    ...captureBounds(CAPTURE_HEIGHT),
    show: false,
    frame: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#262624",
    webPreferences: webPreferences(),
  });
  // Appears over whatever is on screen, including full-screen apps.
  captureWin.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });

  const contents = captureWin.webContents;
  keepNavigationInsideFlow(contents);

  // The page may redirect to sign-in and back, so the size follows the route.
  const followRoute = () => {
    if (!captureWin) return;
    const bounds = captureWin.getBounds();
    captureWin.setBounds({ ...bounds, height: currentCaptureHeight() });
  };
  contents.on("did-navigate", followRoute);
  contents.on("did-navigate-in-page", followRoute);

  // The window has no title bar, so give it an invisible strip along the top
  // to drag it by. It lives outside the React root, so page updates keep it.
  contents.on("did-finish-load", () => {
    void contents
      .executeJavaScript(
        `if (!document.getElementById("flow-drag-strip")) {
          const strip = document.createElement("div");
          strip.id = "flow-drag-strip";
          strip.style.cssText = "position:fixed;top:0;left:0;right:0;height:18px;-webkit-app-region:drag;z-index:2147483647;cursor:grab";
          document.documentElement.appendChild(strip);
        }`,
      )
      .catch(() => {});
  });

  contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    // -3 is an aborted load, which is what a redirect looks like.
    if (isMainFrame && code !== -3) captureLoadFailed = true;
  });
  contents.on("did-finish-load", () => {
    if (!isErrorPage(contents)) captureLoadFailed = false;
  });

  contents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && !input.isComposing) {
      event.preventDefault();
      dismissCapture();
    }
  });

  captureWin.on("blur", () => {
    // Clicking away dismisses, but not during sign-in, which sends you to a browser.
    if (captureWin && isCaptureUrl(contents.getURL())) captureWin.hide();
  });
  captureWin.on("closed", () => {
    captureWin = null;
  });

  void captureWin.loadURL(`${FLOW_URL}/capture`).catch(() => {
    captureLoadFailed = true;
  });
}

function isErrorPage(contents) {
  return contents.getURL().startsWith("chrome-error:");
}

function showCapture() {
  if (!captureWin) createCaptureWindow();
  if (captureLoadFailed) {
    captureLoadFailed = false;
    void captureWin.loadURL(`${FLOW_URL}/capture`).catch(() => {
      captureLoadFailed = true;
    });
  }
  captureWin.setBounds(captureBounds(currentCaptureHeight()));
  app.show();
  captureWin.show();
  captureWin.focus();
  app.focus({ steal: true });
}

function dismissCapture() {
  if (!captureWin || !captureWin.isVisible()) return;
  captureWin.hide();
  // Hiding the whole app is what hands focus back to whatever you were doing.
  if (!streamWin || !streamWin.isVisible()) app.hide();
}

function toggleCapture() {
  if (captureWin && captureWin.isVisible() && captureWin.isFocused()) dismissCapture();
  else showCapture();
}

function openStream() {
  if (captureWin) captureWin.hide();
  if (!streamWin) {
    streamWin = new BrowserWindow({
      width: 1100,
      height: 760,
      minWidth: 420,
      minHeight: 400,
      show: false,
      title: "Flow",
      backgroundColor: "#262624",
      webPreferences: webPreferences(),
    });
    keepNavigationInsideFlow(streamWin.webContents);
    streamWin.once("ready-to-show", () => streamWin && streamWin.show());
    streamWin.on("closed", () => {
      streamWin = null;
      // Back to a menu-bar-only app once the full window is gone.
      if (app.dock) app.dock.hide();
    });
    void streamWin.loadURL(`${FLOW_URL}/`).catch((error) => {
      console.error("Could not load the stream", error);
    });
  } else {
    streamWin.show();
  }
  // While the full window is open Flow behaves like a normal app: Dock icon, Cmd-Tab.
  if (app.dock) void app.dock.show();
  app.show();
  app.focus({ steal: true });
  streamWin.focus();
}

function applyHotkey(accelerator) {
  globalShortcut.unregisterAll();
  let registered = false;
  try {
    registered = globalShortcut.register(accelerator, toggleCapture);
  } catch (error) {
    console.error("Could not register hotkey", error);
  }
  if (registered) {
    settings.hotkey = accelerator;
    saveSettings();
  }
  return registered;
}

function hotkeyLabel(accelerator) {
  return HOTKEYS.find((hotkey) => hotkey.accelerator === accelerator)?.label ?? accelerator;
}

function setUpHotkey() {
  const tried = [settings.hotkey, ...HOTKEYS.map((hotkey) => hotkey.accelerator)];
  const wanted = settings.hotkey;
  for (const accelerator of new Set(tried)) {
    if (!applyHotkey(accelerator)) continue;
    if (accelerator !== wanted) {
      void dialog.showMessageBox({
        type: "info",
        message: `${hotkeyLabel(wanted)} is taken by another app`,
        detail: `Flow is using ${hotkeyLabel(accelerator)} instead. You can change it from the menu bar icon.`,
      });
    }
    return;
  }
  void dialog.showMessageBox({
    type: "warning",
    message: "Flow couldn't set a hotkey",
    detail:
      "Other apps are using all of the shortcuts Flow offers. Open Flow from the menu bar icon instead.",
  });
}

function chooseHotkey(accelerator) {
  const previous = settings.hotkey;
  if (!applyHotkey(accelerator)) {
    applyHotkey(previous);
    void dialog.showMessageBox({
      type: "warning",
      message: `${hotkeyLabel(accelerator)} is taken by another app`,
      detail: `Flow is still using ${hotkeyLabel(previous)}.`,
    });
  }
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const label = hotkeyLabel(settings.hotkey);
  tray.setToolTip(`Flow — ${label} to capture a thought`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `New note  (${label})`, click: showCapture },
      { label: "Open stream", click: openStream },
      { type: "separator" },
      {
        label: "Hotkey",
        submenu: HOTKEYS.map((hotkey) => ({
          label: hotkey.label,
          type: "radio",
          checked: hotkey.accelerator === settings.hotkey,
          click: () => chooseHotkey(hotkey.accelerator),
        })),
      },
      {
        label: "Start at login",
        type: "checkbox",
        enabled: app.isPackaged,
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
      },
      { type: "separator" },
      { label: "Quit Flow", click: () => app.quit() },
    ]),
  );
}

function createTray() {
  // Template image adapts to light/dark menu bars.
  const iconPath = path.join(__dirname, "tray-iconTemplate.png");
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  refreshTrayMenu();
}

/** The browser hands back a one-time token; the window trades it for a session. */
function handleSignInUrl(url) {
  let tokenHash = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === `${PROTOCOL}:` && parsed.hostname === "auth") {
      tokenHash = parsed.searchParams.get("token_hash");
    }
  } catch {
    return;
  }
  if (!tokenHash || !/^[A-Za-z0-9_-]+$/.test(tokenHash)) return;

  if (!app.isReady()) {
    pendingSignInUrl = url;
    return;
  }
  if (!captureWin) createCaptureWindow();
  const contents = captureWin.webContents;
  const onSignedIn = () => {
    if (!isCaptureUrl(contents.getURL())) return;
    contents.off("did-navigate", onSignedIn);
    contents.off("did-navigate-in-page", onSignedIn);
    // Both windows share one session, so the stream can leave its sign-in page now.
    if (streamWin) void streamWin.loadURL(`${FLOW_URL}/`).catch(() => {});
  };
  contents.on("did-navigate", onSignedIn);
  contents.on("did-navigate-in-page", onSignedIn);
  void captureWin
    .loadURL(`${FLOW_URL}/auth?next=/capture#desktop_token=${encodeURIComponent(tokenHash)}`)
    .catch((error) => console.error("Could not finish sign-in", error));
  showCapture();
}

function onFlowMessage(channel, handler) {
  ipcMain.on(channel, (event) => {
    // Pages are remote, so only Flow's own origin may drive the app.
    if (event.senderFrame && isFlowUrl(event.senderFrame.url)) handler();
  });
}

onFlowMessage("flow:dismiss", dismissCapture);
onFlowMessage("flow:open-stream", openStream);
onFlowMessage("flow:browser-sign-in", () => {
  void shell.openExternal(`${FLOW_URL}/desktop-auth`);
});

// macOS can deliver the sign-in link before the app has finished launching.
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleSignInUrl(url);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Opening Flow from the Dock, Finder, Launchpad or Spotlight shows the full
  // stream; the hotkey is what summons the small capture pad.
  app.on("second-instance", openStream);
  app.on("activate", openStream);

  app.whenReady().then(() => {
    // Menu-bar accessory: no Dock icon, no Cmd-Tab entry.
    if (app.dock) app.dock.hide();

    loadSettings();
    if (app.isPackaged) {
      app.setAsDefaultProtocolClient(PROTOCOL);
      if (!settings.loginItemConfigured) {
        app.setLoginItemSettings({ openAtLogin: true });
        settings.loginItemConfigured = true;
        saveSettings();
      }
    }

    setUpHotkey();
    createTray();
    // Load hidden so the first summon is instant.
    createCaptureWindow();

    if (pendingSignInUrl) {
      const url = pendingSignInUrl;
      pendingSignInUrl = null;
      handleSignInUrl(url);
    } else if (!app.getLoginItemSettings().wasOpenedAtLogin) {
      // Started by hand rather than at login: show the app, not just a menu-bar icon.
      openStream();
    }
  });

  app.on("will-quit", () => globalShortcut.unregisterAll());

  // Living in the menu bar means closing windows never quits the app.
  app.on("window-all-closed", () => {});
}
