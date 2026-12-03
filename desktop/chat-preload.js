// 聊天窗口桥接
const { contextBridge, ipcRenderer } = require('electron');

let imgCb = null;
ipcRenderer.on('chat:imageReady', () => {
  if (typeof imgCb === 'function') { try { imgCb(); } catch (e) {} }
});

contextBridge.exposeInMainWorld('ChatHost', {
  send: (text) => ipcRenderer.invoke('chat:send', text),
  history: () => JSON.stringify(ipcRenderer.sendSync('chat:history') || []),
  clear: () => ipcRenderer.send('chat:clear'),
  close: () => ipcRenderer.send('pet:closeChat'),
  capture: () => ipcRenderer.send('chat:capture'),
  hideForCapture: () => ipcRenderer.send('chat:hideForCapture'),

  // 截图提问：取待发送的图片（dataURL），发完清空
  pendingImage: () => ipcRenderer.sendSync('chat:pendingImage') || '',
  clearImage: () => ipcRenderer.send('chat:clearImage'),
  onImageReady: (cb) => { imgCb = cb; },
});
