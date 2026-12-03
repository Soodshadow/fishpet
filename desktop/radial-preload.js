// 轮盘桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('RadialHost', {
  choose: (what) => ipcRenderer.send('radial:choose', what || ''),
});
