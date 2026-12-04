// ============================================================
//  设置存储
//
//  存在 desktop/settings.json。缺字段一律回落默认值，
//  这样以后加字段不用写迁移。
// ============================================================
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

// 打包后 __dirname 在 app 目录（可能只读），配置必须写到 userData。
// 开发态仍留在 desktop/ 下，方便直接看。
const FILE = app.isPackaged
  ? path.join(app.getPath('userData'), 'settings.json')
  : path.join(__dirname, 'settings.json');

const DEFAULTS = {
  // 外观
  petWidth: 160,        // 角色宽度（CSS px，注意是「角色」不是「窗口」）
  alpha: 1,             // 整体透明度 0.3 ~ 1
  // 行为
  actMul: 1,            // 动作频率倍数
  talkMul: 1,           // 说话频率倍数
  edgeHide: false,      // 贴边半隐
  hoverReact: true,     // 鼠标靠近有反应
  // 语音
  ttsOn: false,
  ttsRate: 1.0,
  volume: 1.0,          // 语音音量 0~1
  voiceName: '',        // 音色；留空=自动挑第一个中文语音
  // 对话
  apiKey: '',           // DeepSeek API Key，默认为空 = 不启用对话
  model: 'deepseek-chat',
  visionModel: '',      // 留空则图片也走 model
  persona: '',          // 留空用内置人设
  windowContext: true,  // 读前台窗口标题当上下文（不读内容）
  // 系统
  autoStart: false,     // 开机自启，默认关闭
  // 位置（由拖动时自动记录）
  lastX: null,
  lastY: null,
};

let cache = null;

const DEFAULT_TEMPLATE = path.join(__dirname, 'settings.default.json');

function load() {
  if (cache) return cache;
  const out = Object.assign({}, DEFAULTS);

  // 首次运行：如果打包时带了默认配置，先铺一层底
  try {
    if (!fs.existsSync(FILE) && fs.existsSync(DEFAULT_TEMPLATE)) {
      const t = JSON.parse(fs.readFileSync(DEFAULT_TEMPLATE, 'utf8'));
      for (const k of Object.keys(DEFAULTS)) {
        if (t[k] !== undefined && t[k] !== null) out[k] = t[k];
      }
      cache = out;
      try { fs.writeFileSync(FILE, JSON.stringify(out, null, 2), 'utf8'); } catch (e) {}
      return out;
    }
  } catch (e) { /* 模板坏了就当没有 */ }

  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const obj = JSON.parse(raw);
    for (const k of Object.keys(DEFAULTS)) {
      if (obj[k] !== undefined && obj[k] !== null) out[k] = obj[k];
    }
  } catch (e) {
    // 首次运行 / 文件损坏：用默认值
  }
  cache = out;
  return out;
}

function save(patch) {
  const cur = load();
  for (const k of Object.keys(patch || {})) {
    if (k in DEFAULTS) cur[k] = patch[k];
  }
  try {
    fs.writeFileSync(FILE, JSON.stringify(cur, null, 2), 'utf8');
  } catch (e) {
    console.error('[settings] 写入失败:', e.message);
  }
  return cur;
}

// ---------------- 开机自启 ----------------

/**
 * Electron 内置的登录项接口，写 HKCU\...\Run。
 * 开发态（未打包）时 path 是 electron.exe，args 是应用目录，
 * 打包后自动变成 exe 自身，不用改代码。
 */
function applyAutoStart(enabled) {
  try {
    if (process.platform !== 'win32') {
      app.setLoginItemSettings({ openAtLogin: !!enabled });
      return true;
    }
    // 打包后 exe 本身就是应用，只传 --hidden；
    // 开发态 electron.exe 需要额外一个 app 路径参数。
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath,
      args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'],
    });
    return true;
  } catch (e) {
    console.error('[settings] 设置开机自启失败:', e.message);
    return false;
  }
}

function isAutoStartOn() {
  try {
    if (process.platform !== 'win32') return !!app.getLoginItemSettings().openAtLogin;
    return !!app.getLoginItemSettings({
      path: process.execPath,
      args: app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'],
    }).openAtLogin;
  } catch (e) {
    return false;
  }
}

/** 启动时把持久化的设置应用一遍（比如上次开了自启，注册表要跟设置一致） */
function syncAutoStartOnBoot() {
  const s = load();
  if (s.autoStart !== isAutoStartOn()) {
    applyAutoStart(s.autoStart);
  }
}

module.exports = { DEFAULTS, load, save, applyAutoStart, isAutoStartOn, syncAutoStartOnBoot, FILE };
