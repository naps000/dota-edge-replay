// DOTA EDGE Overlay: a transparent, click-through, always-on-top window over the game.
// It starts the companion (which receives Dota's Game State Integration feed) and shows its /overlay page.
// The window is an ordinary desktop window; nothing is injected into Dota. Dota must run in borderless-windowed mode.
const { app, BrowserWindow, Tray, Menu, globalShortcut, nativeImage, screen, shell } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");

const PORT = 4700;
const URL = `http://127.0.0.1:${PORT}`;
let win, tray, companion, visible = true;

function startCompanion() {
  const exe = process.platform === "win32" ? "companion.exe" : "companion";
  const file = app.isPackaged ? path.join(process.resourcesPath, exe) : path.join(__dirname, "bin", exe);
  const args = ["-no-open", "-port", String(PORT)];
  if (process.argv.includes("--simulate")) args.push("-simulate");   // fake match, to try the overlay without Dota
  companion = spawn(file, args, { stdio: "ignore", windowsHide: true });
  companion.on("error", (e) => console.error("could not start the companion:", e.message));
}

// Resolve once the companion answers, so the window never loads an error page.
function whenReady(tries = 50) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => http.get(`${URL}/api/state`, (res) => { res.resume(); resolve(); })
      .on("error", () => (n ? setTimeout(() => attempt(n - 1), 200) : reject(new Error("companion did not start"))));
    attempt(tries);
  });
}

function createWindow() {
  const { bounds } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...bounds, transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true,
    hasShadow: false, alwaysOnTop: true, show: false, backgroundColor: "#00000000",
    webPreferences: { backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
  });
  win.setAlwaysOnTop(true, "screen-saver");   // above borderless-windowed games
  win.setIgnoreMouseEvents(true);             // every click goes through to the game
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadURL(`${URL}/overlay`);
  win.once("ready-to-show", () => win.showInactive());
  if (process.env.OVERLAY_SELFTEST) setTimeout(async () => {   // CI / headless check: page loaded and talking to the companion
    const r = await win.webContents.executeJavaScript("JSON.stringify({live: document.getElementById('hud').className, chips: document.querySelectorAll('.chip').length, rules: rules.length})");
    console.log("SELFTEST", r, "alwaysOnTop", win.isAlwaysOnTop(), "bounds", JSON.stringify(win.getBounds()));
    app.quit();
  }, 6000);
}

function toggle() {
  visible = !visible;
  if (visible) win.showInactive(); else win.hide();
  tray.setContextMenu(menu());
}

function menu() {
  return Menu.buildFromTemplate([
    { label: visible ? "Hide overlay  (Ctrl+Shift+O)" : "Show overlay  (Ctrl+Shift+O)", click: toggle },
    { label: "Settings and role…", click: () => shell.openExternal(URL) },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]);
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  startCompanion();
  // 16x16 gold diamond for the tray
  const icon = nativeImage.createFromDataURL("data:image/svg+xml;utf8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M16 3 29 16 16 29 3 16Z" fill="#e3b34f"/></svg>'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip("DOTA EDGE Overlay");
  tray.setContextMenu(menu());
  globalShortcut.register("Control+Shift+O", toggle);
  try { await whenReady(); createWindow(); } catch (e) { console.error(e.message); app.quit(); }
});

app.on("window-all-closed", () => {});      // keep running in the tray
app.on("will-quit", () => { globalShortcut.unregisterAll(); if (companion) companion.kill(); });
