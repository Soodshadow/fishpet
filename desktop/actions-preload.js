// 动作面板桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ActionsHost', {
  list: () => ipcRenderer.sendSync('actions:list') || '{}',
  play: (id) => ipcRenderer.send('actions:play', id),
  random: () => ipcRenderer.send('actions:random'),
  idle: () => ipcRenderer.send('actions:idle'),
  close: () => ipcRenderer.send('actions:close'),
});
