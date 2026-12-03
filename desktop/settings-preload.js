// 设置窗口的桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('SettingsHost', {
  load: () => JSON.stringify(ipcRenderer.sendSync('settings:load') || {}),
  save: (json) => ipcRenderer.send('settings:save', json),
  close: () => ipcRenderer.send('settings:close'),
});
