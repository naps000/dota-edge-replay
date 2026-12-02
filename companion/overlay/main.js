// DOTA EDGE Overlay: a transparent, click-through, always-on-top window over the game.
// It starts the companion (which receives Dota's Game State Integration feed) and shows its /overlay page.
// The window is an ordinary desktop window; nothing is injected into Dota. Dota must run in borderless-windowed mode.
//
// Safety properties:
//  - The window can never take keyboard focus (focusable: false), so a click on it cannot pull you out of the game.
//  - It ignores the mouse entirely unless interact mode is on (Ctrl+Alt+Space) or "buttons always clickable" is set.
//  - It cannot be closed by accident: closing is refused except through Quit in the tray menu.
//  - The only thing it ever reads besides the companion is a screenshot of the top bar, to recognise the hero portraits.
//  - If the companion process, the page or the renderer dies, it is restarted; the window stays on top.
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, screen, shell, desktopCapturer } = require("electron");
const fs = require("node:fs");
const scan = require("./scan");
const { spawn } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");

const PORT = 4700;
const URL = `http://127.0.0.1:${PORT}`;
let win, tray, companion, visible = true, interact = false, quitting = false, restarts = 0;

process.on("uncaughtException", (e) => console.error("overlay error:", e));   // never show a crash dialog over the game
process.on("unhandledRejection", (e) => console.error("overlay error:", e));

function startCompanion() {
  const exe = process.platform === "win32" ? "companion.exe" : "companion";
  const file = app.isPackaged ? path.join(process.resourcesPath, exe) : path.join(__dirname, "bin", exe);
  const args = ["-no-open", "-port", String(PORT)];
  if (process.argv.includes("--simulate")) args.push("-simulate");   // fake match, to try the overlay without Dota
  companion = spawn(file, args, { stdio: "ignore", windowsHide: true });
  companion.on("error", (e) => console.error("could not start the companion:", e.message));
  companion.on("exit", () => {            // keep it alive for the whole session
    if (quitting) return;
    restarts += 1;
    setTimeout(startCompanion, Math.min(10000, 500 * restarts));
  });
}

// Resolve once the companion answers, so the window never loads an error page.
function whenReady(tries = 50) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => http.get(`${URL}/api/state`, (res) => { res.resume(); resolve(); })
      .on("error", () => (n ? setTimeout(() => attempt(n - 1), 200) : reject(new Error("companion did not start"))));
    attempt(tries);
  });
}

const js = (code) => win && !win.isDestroyed() && win.webContents.executeJavaScript(code).catch(() => {});

function setInteract(on) {
  interact = !!on;
  if (!win || win.isDestroyed()) return;
  if (!interact) win.setIgnoreMouseEvents(true, { forward: true });
  js(`setInteract(${interact})`);
  tray.setContextMenu(menu());
}

function createWindow() {
  const { bounds } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...bounds, transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true,
    minimizable: false, maximizable: false, closable: false, hasShadow: false, alwaysOnTop: true, show: false, backgroundColor: "#00000000",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required", preload: path.join(__dirname, "preload.js") },
  });
  win.setAlwaysOnTop(true, "screen-saver");   // above borderless-windowed games
  // Every click goes through to the game. Mouse moves are still forwarded to the page so it can ask to
  // become clickable while the cursor is over a button and clicking is allowed (see preload.js).
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on("close", (e) => { if (!quitting) e.preventDefault(); });               // no accidental close
  win.on("closed", () => { win = null; if (!quitting) setTimeout(createWindow, 500); });
  win.webContents.on("render-process-gone", () => { if (!quitting) setTimeout(() => win && !win.isDestroyed() && win.reload(), 500); });
  win.webContents.on("did-fail-load", () => { if (!quitting) setTimeout(() => win && !win.isDestroyed() && win.loadURL(`${URL}/overlay`), 2000); });
  win.webContents.on("did-finish-load", () => js(`setInteract(${interact})`));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));             // the page never opens windows
  win.webContents.on("will-navigate", (e, to) => { if (!to.startsWith(URL)) e.preventDefault(); });
  win.loadURL(`${URL}/overlay`);
  win.once("ready-to-show", () => { if (visible) win.showInactive(); });
  if (process.env.OVERLAY_SELFTEST) setTimeout(async () => {   // CI / headless check: page loaded and talking to the companion
    const r = await win.webContents.executeJavaScript("JSON.stringify({live: document.getElementById('hud').className, chips: document.querySelectorAll('.chip').length, skills: document.querySelectorAll('.skill').length, shell: !!window.overlayShell, locked: !document.body.classList.contains('interact') && !document.body.classList.contains('unlock'), rules: rules.length})");
    win.close();   // must be refused
    console.log("SELFTEST", r, "alwaysOnTop", win.isAlwaysOnTop(), "stillOpenAfterClose", !win.isDestroyed(), "bounds", JSON.stringify(win.getBounds()));
    quitting = true; app.quit();
  }, 6000);
}

function toggle() {
  visible = !visible;
  if (win && !win.isDestroyed()) { if (visible) win.showInactive(); else win.hide(); }
  tray.setContextMenu(menu());
}

function menu() {
  return Menu.buildFromTemplate([
    { label: (interact ? "Close" : "Open") + " overlay settings  (Ctrl+Alt+Space)", click: () => setInteract(!interact) },
    { label: visible ? "Hide overlay  (Ctrl+Shift+O)" : "Show overlay  (Ctrl+Shift+O)", click: toggle },
    { label: "Pick enemy heroes  (Ctrl+Alt+E)", click: () => { setInteract(true); js("openPicker()"); } },
    { label: "Mute / unmute voice  (Ctrl+Shift+M)", click: () => js("toggleMute()") },
    { label: "Settings page in browser…", click: () => shell.openExternal(URL) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ]);
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  startCompanion();
  const icon = nativeImage.createFromPath(path.join(__dirname, "build", "tray.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip("DOTA EDGE Overlay");
  tray.setContextMenu(menu());

  const post = (pathname, body) => {
    const req = http.request(`${URL}${pathname}`, { method: "POST", headers: { "Content-Type": "application/json" } });
    req.on("error", () => {}); req.end(JSON.stringify(body));
  };
  // Hotkeys come from the saved settings (the page sends them whenever they change). A combination another
  // program already owns simply does not register; nothing breaks.
  let draftOpen = false;
  const actions = {
    settings: () => setInteract(!interact),                              // access the overlay: settings + clickable buttons
    toggle,
    mute: () => js("toggleMute()"),
    enemies: () => { setInteract(true); js("openPicker()"); },
    draft: () => { draftOpen = !draftOpen; post("/api/draft", { open: draftOpen }); },   // manual draft panel
    guide: () => js("toggleFeed()"),                                     // the one-line coming-up notes
    roshan: () => post("/api/cast", { roshan: true }),
    tormentor: () => post("/api/cast", { tormentor: true }),
  };
  const registerHotkeys = (keys) => {
    globalShortcut.unregisterAll();
    const key = (accel, fn) => { try { if (accel) globalShortcut.register(accel, fn); } catch (e) { console.error("hotkey", accel, e.message); } };
    for (const [action, fn] of Object.entries(actions)) key(keys[action], fn);
    for (let n = 1; n <= 5; n++) {
      key(keys.ult && `${keys.ult}+${n}`, () => post("/api/cast", { slot: n }));                        // enemy N used their ultimate
      key(keys.buyback && `${keys.buyback}+${n}`, () => post("/api/cast", { slot: n, buyback: true })); // enemy N bought back
    }
  };
  registerHotkeys({ settings: "Control+Alt+Space", toggle: "Control+Shift+O", mute: "Control+Shift+M", enemies: "Control+Alt+E", draft: "Control+Alt+D",
    guide: "Control+Alt+G", roshan: "Control+Alt+R", tormentor: "Control+Alt+T", ult: "Control+Alt", buyback: "Control+Alt+Shift" });   // defaults until the page reports the saved ones
  ipcMain.on("hotkeys", (_e, keys) => { if (keys && typeof keys === "object") registerHotkeys(keys); });
  ipcMain.on("open-settings", () => shell.openExternal(`${URL}/#hotkeys`));

  // Read the hero lineups from a picture of the screen (see scan.js). Nothing is read from the game itself.
  let templates = null, scanning = false;
  const getJSON = (pathname) => new Promise((resolve, reject) => http.get(`${URL}${pathname}`, (res) => {
    let body = ""; res.setEncoding("utf8"); res.on("data", (d) => { body += d; }); res.on("end", () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
  }).on("error", reject));
  ipcMain.handle("scan", async (_e, own) => {
    if (scanning) return { ok: false, reason: "busy", slots: [] };
    scanning = true;
    try {
      if (!templates) templates = scan.load(await getJSON("/api/scan"));
      const display = screen.getPrimaryDisplay(), { width, height } = display.size, w = Math.min(1600, width);
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: w, height: Math.round((height * w) / width) } });
      const src = sources.find((x) => String(x.display_id) === String(display.id)) || sources[0];
      if (!src || src.thumbnail.isEmpty()) return { ok: false, reason: "no screenshot", slots: [] };
      const size = src.thumbnail.getSize(), result = await scan.detect(src.thumbnail.toBitmap(), size.width, size.height, templates, String(own || ""));
      try {   // keep the last top-bar picture and result next to the settings, to send along when detection goes wrong
        const dir = app.getPath("userData");
        fs.writeFileSync(path.join(dir, "last-scan.png"), src.thumbnail.crop({ x: 0, y: 0, width: size.width, height: Math.ceil(size.height * 0.1) }).toPNG());
        fs.writeFileSync(path.join(dir, "last-scan.json"), JSON.stringify({ own, size, result }, null, 1));
      } catch { /* not important */ }
      return result;
    } catch (e) { return { ok: false, reason: String(e && e.message || e), slots: [] }; } finally { scanning = false; }
  });

  ipcMain.on("clickable", (_e, on) => win && !win.isDestroyed() && win.setIgnoreMouseEvents(!on, { forward: true }));
  ipcMain.on("interact", (_e, on) => setInteract(on));
  // Some games re-assert their own topmost state; put the overlay back on top regularly.
  setInterval(() => { if (win && !win.isDestroyed() && visible) win.setAlwaysOnTop(true, "screen-saver"); }, 5000);

  try { await whenReady(); createWindow(); } catch (e) { console.error(e.message); quitting = true; app.quit(); }
});

app.on("second-instance", () => {});         // a second launch does nothing; the first keeps running
app.on("window-all-closed", () => {});       // keep running in the tray
app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => { globalShortcut.unregisterAll(); if (companion) companion.kill(); });
