const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("scores", {
  library: () => ipcRenderer.invoke("library"),
  open: () => ipcRenderer.invoke("open"),
  load: (file, themeName) => ipcRenderer.invoke("load", file, themeName),
  onProgress: callback => { ipcRenderer.on("progress", (_, message) => callback(message)); },
  onChange: callback => ipcRenderer.on("changed", () => callback()),
});
