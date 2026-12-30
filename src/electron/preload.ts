import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("diskboardDesktop", {
  isDesktop: true,
  quit: () => ipcRenderer.invoke("diskboard:quit"),
});
