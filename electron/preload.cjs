/**
 * The only desktop abilities the Flow web app can reach. Each call is a fixed
 * message with no arguments, and main.cjs also checks where it came from.
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flowDesktop", {
  dismiss: () => ipcRenderer.send("flow:dismiss"),
  openStream: () => ipcRenderer.send("flow:open-stream"),
  openBrowserSignIn: () => ipcRenderer.send("flow:browser-sign-in"),
});
