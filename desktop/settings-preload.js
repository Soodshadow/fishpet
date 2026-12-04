// 设置窗口的桥接
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('SettingsHost', {
  load: () => JSON.stringify(ipcRenderer.sendSync('settings:load') || {}),
  save: (json) => ipcRenderer.send('settings:save', json),
  close: () => ipcRenderer.send('settings:close'),

  // 音色列表（同步；首次约 1~2 秒，之后走缓存）
  voices: (force) => ipcRenderer.sendSync('tts:voices', !!force) || [],
  // 打开系统「语音」设置页，让用户装语音包
  openVoiceSettings: () => ipcRenderer.send('tts:openVoiceSettings'),
});
