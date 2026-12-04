// ============================================================
//  小鱼桌宠 · PC 桥接层
//
//  把 PC 侧能力封装成和 Android 那套一模一样的方法名，
//  pet.js 里只需要：
//     var N = window.AndroidPet || window.PetHost || null;
//  其余代码两端共用。
// ============================================================
const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

const SHARED = path.resolve(path.join(__dirname, '..', 'shared'));

// ---- 动作池（同步读，页面启动时就要） ----
let animCfg = '{}';
let animBbox = '{}';
try {
  animCfg = fs.readFileSync(path.join(SHARED, 'anim-config.json'), 'utf8');
} catch (e) {
  console.error('[PetHost] anim-config.json 读取失败:', e.message);
}
// 每个动作自己的 alpha 包围盒，用于「窗口跟着动作变大变小」
try {
  animBbox = fs.readFileSync(path.join(SHARED, 'anim-bbox.json'), 'utf8');
} catch (e) {
  console.error('[PetHost] anim-bbox.json 读取失败:', e.message);
}

// ---- 先标定 CSS px ↔ DIP，再拿几何 ----
// preload 执行时窗口已经建好，innerWidth 可用；不标定的话坐标会偏 4~6%
try {
  ipcRenderer.send('pet:sync', window.innerWidth || 0, window.innerHeight || 0);
} catch (e) { /* 拿不到就让 main 用默认 ratio */ }

const M = Object.assign(
  { x: 0, y: 0, winW: 220, winH: 317, scrW: 1920, scrH: 1040, scrX: 0, scrY: 0 },
  ipcRenderer.sendSync('pet:metrics') || {}
);

const pos = { x: M.x, y: M.y };

// ---- 设置：统一从主进程取，避免两边各读一份文件 ----
let S = { actMul: 1, talkMul: 1, alpha: 1, edgeHide: 0, hoverReact: 1, ttsOn: 0, ttsRate: 1 };

function refreshSettings() {
  try {
    const v = ipcRenderer.sendSync('settings:load');
    if (v && typeof v === 'object') S = v;
  } catch (e) { /* 用默认值 */ }
}
refreshSettings();

// 设置窗口保存后主进程会广播，页面据此重读
ipcRenderer.on('pet:settingsChanged', () => {
  refreshSettings();
  if (typeof onChangedCb === 'function') {
    try { onChangedCb(); } catch (e) {}
  }
});

let onChangedCb = null;
let replyCb = null;
let playCb = null;
let idleCb = null;

ipcRenderer.on('pet:play', (_e, id) => {
  if (typeof playCb === 'function') { try { playCb(id); } catch (err) {} }
});
ipcRenderer.on('pet:idle', () => {
  if (typeof idleCb === 'function') { try { idleCb(); } catch (err) {} }
});

ipcRenderer.on('pet:reply', (_e, line) => {
  if (typeof replyCb === 'function') {
    try { replyCb(line); } catch (err) {}
  }
});

contextBridge.exposeInMainWorld('PetHost', {
  // --- 几何 ---
  // 注意：PC 侧所有坐标都是 DIP（= CSS px），所以 getDensity 返回 1。
  getScreenWidth: () => M.scrW,
  getScreenHeight: () => M.scrH,
  getWidth: () => M.winW,
  getHeight: () => M.winH,
  getX: () => pos.x,
  getY: () => pos.y,
  getDensity: () => 1,

  moveTo: (x, y) => {
    pos.x = x; pos.y = y;
    ipcRenderer.send('pet:move', x, y);
  },
  rememberPos: (x, y) => {
    pos.x = x; pos.y = y;
    ipcRenderer.send('pet:rememberPos', x, y);
  },

  // --- 声音 / 面板 / 对话（P2 实现） ---
  speak: (t) => ipcRenderer.invoke('pet:speak', t),
  openPanel: (tab) => ipcRenderer.invoke('pet:openPanel', tab || ''),
  openApp: () => {},
  hidePet: () => {},

  // --- 设置 / 动作池 ---
  getSettings: () => [
    S.actMul, S.talkMul, S.alpha,
    S.edgeHide ? 1 : 0,
    S.ttsOn ? 1 : 0,
    S.ttsRate,
    S.hoverReact ? 1 : 0,
    S.petWidth || 160,
    S.voiceName || '',
  ].join('|'),

  // 设置变更回调（页面重读 SET 用）
  onSettingsChanged: (cb) => { onChangedCb = cb; },
  getAnimConfig: () => animCfg,
  getAnimBbox: () => animBbox,
  // 所有显示器几何（DIP）；跨屏移动要用
  getDisplays: () => ipcRenderer.sendSync('pet:displays') || { displays: [], cursor: { x: 0, y: 0 } },

  // 让窗口跟着动作改尺寸（主进程会保持底部中心不动）
  resize: (w, h) => ipcRenderer.send('pet:resize', w, h),

  // --- 杂项 ---
  toast: (msg) => console.log('[toast]', msg),
  chat: (t) => ipcRenderer.invoke('pet:chat', t),
  clearChat: () => {},
  // 主动嘀咕：返回 Promise<string|null>
  whisper: () => ipcRenderer.invoke('pet:whisper'),
  // 是否配了 API Key（每次现读，设置一保存就生效）
  hasKey: () => {
    try {
      const v = ipcRenderer.sendSync('settings:load') || {};
      return !!(v.apiKey && String(v.apiKey).trim());
    } catch (e) { return false; }
  },

  // 主进程把她要说的话推过来
  onReply: (cb) => { replyCb = cb; },
  // 动作面板点选后，主进程通知播放
  onPlay: (cb) => { playCb = cb; },
  onIdle: (cb) => { idleCb = cb; },

  // PC 侧拖动由 JS 处理（鼠标），不走原生
  hasNativeDrag: () => false,
});
