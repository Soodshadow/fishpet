// 框选遮罩的桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('RegionHost', {
  done: (rect) => ipcRenderer.send('region:done', rect),
  cancel: () => ipcRenderer.send('region:cancel'),
});
