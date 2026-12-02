// Bridge between the overlay page and the window: click-through control, interact mode and hotkeys.
const { contextBridge, ipcRenderer } = require("electron");
let last = false;
contextBridge.exposeInMainWorld("overlayShell", {
  // true while the cursor is over a button that may be clicked; the window ignores the mouse otherwise
  setClickable: (on) => { if (!!on !== last) { last = !!on; ipcRenderer.send("clickable", last); } },
  // interact mode on/off requested from the page (the "Done" button, or opening the hero picker)
  setInteract: (on) => ipcRenderer.send("interact", !!on),
  // the saved hotkeys (action -> accelerator); the window registers them
  setHotkeys: (keys) => ipcRenderer.send("hotkeys", keys),
  // open the settings page in the browser, where hotkeys can be changed (the overlay itself never takes the keyboard)
  openSettings: () => ipcRenderer.send("open-settings"),
  // read the ten hero portraits from the top of the screen; resolves to {ok, slots: [{hero, side, score}]}
  scanHeroes: (own) => ipcRenderer.invoke("scan", own),
});
