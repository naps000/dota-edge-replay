// Lets the overlay page switch the window between click-through and clickable (enemy-skill buttons, hero picker).
const { contextBridge, ipcRenderer } = require("electron");
let last = false;
contextBridge.exposeInMainWorld("overlayShell", {
  setClickable: (on) => { if (!!on !== last) { last = !!on; ipcRenderer.send("clickable", last); } },
});
