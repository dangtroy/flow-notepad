/**
 * Flow desktop shell (macOS menu-bar app).
 *
 * Loads the published Flow web app inside a frameless floating window.
 * ⌥Space summons/hides it from anywhere; Esc dismisses it. The app lives
 * in the menu bar and never appears in the Dock.
 *
 * CommonJS on purpose: package.json sets "type": "module", so a .js main
 * file would run as an ES module where __dirname is undefined.
 */
const { app, BrowserWindow, globalShortcut, Tray, Menu, nativeImage, screen, shell } = require("electron");
const path = require("path");

const FLOW_URL = "https://flow.dangtroy.workers.dev";
const SUMMON_SHORTCUT = "Alt+Space";

let win = null;
let tray = null;

function windowBounds() {
  // Float centered near the top of the display the cursor is on, Wisp-style.
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width } = display.workArea;
  const w = Math.min(560, width - 48);
  const h = 640;
  return {
    x: Math.round(x + (width - w) / 2),
    y: y + 120,
    width: w,
    height: h,
  };
}

function createWindow() {
  win = new BrowserWindow({
    ...windowBounds(),
    show: false,
    frame: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#262624",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // Persistent session partition: sign in once, stay signed in.
      partition: "persist:flow",
    },
  });

  win.loadURL(FLOW_URL);

  // Open anything that isn't the app itself (external links) in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(FLOW_URL)) return { action: "allow" };
    void shell.openExternal(url);
    return { action: "deny" };
  });

  // Esc dismisses the window, matching the summon-and-vanish workflow.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      event.preventDefault();
      hideWindow();
    }
  });

  win.on("blur", () => {
    // Clicking away dismisses, like a launcher. Comment out if unwanted.
    hideWindow();
  });

  win.on("closed", () => {
    win = null;
  });
}

function showWindow() {
  if (!win) createWindow();
  win.setBounds(windowBounds());
  win.show();
  win.focus();
}

function hideWindow() {
  if (win && win.isVisible()) win.hide();
}

function toggleWindow() {
  if (win && win.isVisible() && win.isFocused()) hideWindow();
  else showWindow();
}

function createTray() {
  // Template image adapts to light/dark menu bars.
  const iconPath = path.join(__dirname, "tray-iconTemplate.png");
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("Flow — ⌥Space to capture a thought");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Flow  (⌥Space)", click: showWindow },
      { type: "separator" },
      { label: "Quit Flow", click: () => app.quit() },
    ]),
  );
  tray.on("click", toggleWindow);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showWindow);

  app.whenReady().then(() => {
    // Menu-bar accessory: no Dock icon, no Cmd-Tab entry.
    if (app.dock) app.dock.hide();

    createTray();
    globalShortcut.register(SUMMON_SHORTCUT, toggleWindow);
    // Open hidden so the session (and sign-in) is warm before first summon.
    createWindow();
  });

  app.on("will-quit", () => globalShortcut.unregisterAll());

  // Living in the menu bar means closing windows never quits the app.
  app.on("window-all-closed", (event) => event.preventDefault());
}
