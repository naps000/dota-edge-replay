// Bridge between the overlay page and the window: click-through control and interact mode.
const { contextBridge, ipcRenderer } = require("electron");
let last = false;
contextBridge.exposeInMainWorld("overlayShell", {
  // true while the cursor is over a button that may be clicked; the window ignores the mouse otherwise
  setClickable: (on) => { if (!!on !== last) { last = !!on; ipcRenderer.send("clickable", last); } },
  // interact mode on/off requested from the page (the "Done" button, or opening the hero picker)
  setInteract: (on) => ipcRenderer.send("interact", !!on),
});
