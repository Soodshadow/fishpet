// ============================================================
//  小鱼桌宠 · Windows 外壳
//
//  职责边界（很重要）：
//    渲染 / 物理 / 动画 / 气泡 → 全在 shared/pet/pet.js
//    本文件只负责：透明窗口、置顶、位置、托盘、系统调用
//
//  两条硬约束（都踩过）：
//    1. 不能用 file:// 加载页面。Chromium 把 file:// 当不透明源，
//       视频会被判跨域，gl.texImage2D 直接抛 SecurityError，画面全透明。
//       → 用自定义协议 app:// 提供 shared/ 下的文件，同源。
//    2. 必须 backgroundThrottling:false，否则切窗口后动画停。
// ============================================================
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, protocol, net, shell } = require('electron');

// Windows 上「透明窗口 + 硬件加速」会导致 WebGL 内容不上屏（窗口全透明）。
// 关掉硬件加速走软件合成，透明就正常了。小尺寸桌宠这点开销可以接受。
if (process.env.FISHPET_GPU !== '1') {
  app.disableHardwareAcceleration();
}

const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const S = require('./settings');
const Chat = require('./chat');
const Tts = require('./tts');
const Cap = require('./capture');
const Win = require('./wininfo');

const SHARED = path.resolve(path.join(__dirname, '..', 'shared'));

// 裁剪框 x 0.225~0.725、y 0.095~0.945（实测并集 x 0.253~0.700 / y 0.172~0.917，四周留余量防贴边裁切）
// 宽高比 = (0.725-0.225)*640 / ((0.945-0.095)*360) ≈ 1.0458
const CHAR_ASPECT = 1.0458;
const BUBBLE_H = 72;                      // 头顶气泡留白

// 初始窗口尺寸。真实尺寸由页面按「当前动作的包围盒」决定（pet:resize），
// 这里只是给一个合理的起点，避免启动瞬间尺寸离谱。
function dims() {
  const w = Math.max(120, Math.min(420, Number(S.load().petWidth) || 240));
  const ch = Math.round(w / CHAR_ASPECT);
  return { w, h: ch + BUBBLE_H };
}

let win = null;
let tray = null;
let quitting = false;

// 页面 CSS px 与 Electron DIP 的比例。
// 这台机器上两者不相等（125% 缩放 + 非整数倍），直接用会让坐标偏 4~6%，
// 表现为宠物跑到屏幕外面。由页面启动时上报 innerWidth 来标定。
let cssRatio = 1;   // 1 CSS px = cssRatio DIP

// ---------------- 自定义协议（同源，替代 file://） ----------------

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function registerAppProtocol() {
  protocol.handle('app', (request) => {
    try {
      const u = new URL(request.url);
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      const target = path.resolve(SHARED, rel);
      // 防目录穿越
      if (target !== SHARED && !target.startsWith(SHARED + path.sep)) {
        return new Response('forbidden', { status: 403 });
      }
      return net.fetch(pathToFileURL(target).toString());
    } catch (e) {
      return new Response('bad request: ' + e.message, { status: 400 });
    }
  });
}

// ---------------- 窗口 ----------------

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;

  const { w: WIN_W, h: WIN_H } = dims();
  const cfgs = S.load();
  // 恢复上次位置；越界就回默认（换分辨率/换屏后旧坐标可能落在屏幕外）
  let x = Math.round(wa.x + wa.width - WIN_W - 60);
  // 没有重力，所以初始就得贴在工作区底边，否则会一直悬空
  let y = Math.round(wa.y + wa.height - WIN_H);
  if (Number.isFinite(cfgs.lastX) && Number.isFinite(cfgs.lastY)) {
    const rx = cfgs.lastX - wa.x, ry = cfgs.lastY - wa.y;
    if (rx >= 0 && rx <= wa.width - WIN_W && ry >= 0 && ry <= wa.height - WIN_H) {
      x = Math.round(cfgs.lastX);
      y = Math.round(cfgs.lastY);
    }
  }

  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x,
    y,
    transparent: true,            // 透明背景
    frame: false,                 // 无边框
    resizable: false,
    useContentSize: true,         // width/height 指客户区，否则创建瞬间会偏 4px
    movable: false,               // 位置只由 JS moveTo 控制
    hasShadow: false,             // 阴影会在透明区留下方框
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,                 // preload 要读 anim-config.json
      backgroundThrottling: false,    // ★ 关键
      webSecurity: true,
      spellcheck: false,
    },
  });

  // 'screen-saver' 层级比普通置顶高，能压住大多数窗口
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  win.setMenuBarVisibility(false);

  win.loadURL('app://fishpet/pet/index.html');

  console.log('[bounds:create]', JSON.stringify(win.getBounds()));

  win.on('resize', () => {
    const b = win.getBounds();
    // 尺寸不该变，变了就是 bug，记下来
    const d = dims();
    if (Math.abs(b.width - d.w) > 1 || Math.abs(b.height - d.h) > 1) {
      console.log('[bounds:resize] UNEXPECTED', JSON.stringify(b));
    }
  });

  win.once('ready-to-show', () => {
    const bb = win.getBounds();
    winW = bb.width;
    winH = bb.height;
    console.log('[bounds:ready]', JSON.stringify(bb));
    if (!process.argv.includes('--hidden')) win.show();
  });

  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
}

// ---------------- IPC ----------------

/**
 * 把 DIP 值对齐到物理像素网格。
 * 不对齐的话：150% 缩放下 setBounds 读回的尺寸带小数，下一次 setBounds 又四舍五入，
 * 每帧 +1px 累积，窗口会一路涨大（实测从 240 涨到 2450）。
 */
function snapDip(v, sf) {
  const s = sf || 1;
  return Math.round(v * s) / s;
}

// 权威窗口尺寸。只能由 pet:resize 更新，其他地方一律读它。
// 绝不能用 win.getBounds().width 反推 —— 150% 缩放下 getBounds 带小数，
// 每次回读再写回会累积，实测把窗口从 240 涨到 13421。
let winW = 0, winH = 0;

function displayScaleAt(x, y) {
  try {
    return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).scaleFactor || 1;
  } catch (e) {
    return 1;
  }
}

function regIpc() {
  // 位置对齐到物理像素网格。
  // 不这么做的话：125% 缩放下每次 setPosition 都会让窗口长 1px，
  // 几十帧后从 224 涨到 716（实测），表现为窗口越拖越大。
  ipcMain.on('pet:move', (_e, x, y) => {
    if (!win || win.isDestroyed()) return;
    // 页面若把 NaN/Infinity 传进来，setBounds 会抛异常把主进程带崩
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = win.getBounds();
    // 页面给的是 CSS px，先换成 DIP
    let nx = x * cssRatio;
    let ny = y * cssRatio;
    // 再对齐到物理像素网格，否则 125% 缩放下每帧会长 1px
    const sf = screen.getDisplayNearestPoint({
      x: Math.round(nx), y: Math.round(ny),
    }).scaleFactor || 1;
    nx = Math.round(nx * sf) / sf;
    ny = Math.round(ny * sf) / sf;
    if (Math.abs(nx - b.x) < 0.01 && Math.abs(ny - b.y) < 0.01) return;
    // 尺寸只在 pet:resize 里定，这里用缓存值，不回读 getBounds
    const sfm = displayScaleAt(nx, ny);
    win.setBounds({
      x: snapDip(nx, sfm), y: snapDip(ny, sfm),
      width: snapDip(winW || b.width, sfm),
      height: snapDip(winH || b.height, sfm),
    });
  });

  // 页面启动时上报自己的 viewport，用来标定 CSS px ↔ DIP
  ipcMain.on('pet:sync', (_e, innerW, innerH) => {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    if (innerW > 0) cssRatio = b.width / innerW;
    console.log('[sync] innerW=' + innerW + ' boundsW=' + b.width + ' ratio=' + cssRatio.toFixed(4));
  });

  // 动作变了要改窗口大小。保持「底部中心」不动，视觉上她才不会跳。
  ipcMain.on('pet:resize', (_e, w, h) => {
    if (!win || win.isDestroyed()) return;
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    const nw = Math.max(80, Math.min(900, Math.round(w)));
    const nh = Math.max(80, Math.min(1200, Math.round(h)));
    const b = win.getBounds();
    if (nw === winW && nh === winH) return;      // 尺寸没变就不用动
    winW = nw;
    winH = nh;

    const sf = displayScaleAt(b.x + b.width / 2, b.y + b.height / 2);
    const nx = snapDip(b.x + (b.width - nw) / 2, sf);
    const ny = snapDip(b.y + (b.height - nh), sf);
    win.setBounds({ x: nx, y: ny, width: snapDip(nw, sf), height: snapDip(nh, sf) });
  });

  // 所有显示器的几何（DIP）。页面据此支持跨屏移动与钳制。
  ipcMain.on('pet:displays', (e) => {
    try {
      const all = screen.getAllDisplays();
      const list = all.map((d) => ({
        id: String(d.id),
        wa: { x: d.workArea.x, y: d.workArea.y, w: d.workArea.width, h: d.workArea.height },
        bounds: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height },
        primary: !!d.internal || d.id === screen.getPrimaryDisplay().id,
      }));
      e.returnValue = {
        displays: list,
        cursor: screen.getCursorScreenPoint(),
      };
    } catch (err) {
      e.returnValue = { displays: [], cursor: { x: 0, y: 0 } };
    }
  });

  ipcMain.on('pet:metrics', (e) => {
    if (!win || win.isDestroyed()) { e.returnValue = null; return; }
    const [x, y] = win.getPosition();
    const b = win.getBounds();
    const d = screen.getDisplayNearestPoint({ x, y });
    // 全部换算成「页面 CSS px」，页面里就不需要知道 DIP 这回事
    e.returnValue = {
      x: x / cssRatio,
      y: y / cssRatio,
      winW: b.width / cssRatio,
      winH: b.height / cssRatio,
      scrW: d.workArea.width / cssRatio,
      scrH: d.workArea.height / cssRatio,
      scrX: d.workArea.x / cssRatio,
      scrY: d.workArea.y / cssRatio,
    };
  });

  // 让 JS 主动上报一次位置变化后的新屏尺寸（多显示器切换时用）
  ipcMain.on('pet:resync', () => {
    if (win && !win.isDestroyed()) win.webContents.send('pet:metricsChanged');
  });

  ipcMain.handle('pet:speak', async (_e, text) => {
    const cfg = S.load();
    if (!cfg.ttsOn) return false;
    Tts.speak(text, cfg.ttsRate, cfg.volume, cfg.voiceName);
    return true;
  });

  ipcMain.handle('pet:openPanel', async (_e, tab) => {
    if (tab === 'chat') openChat();
    else if (tab === 'actions') openActions();
    else if (tab === 'radial') openRadial();
    else if (tab === 'capture') captureAndAsk();
    else openSettings();
    return true;
  });

  // 页面点她 / 双击时用
  ipcMain.handle('pet:chat', async (_e, text) => {
    return doAsk(text, /*toChat*/ false);
  });

  // 主动嘀咕
  ipcMain.handle('pet:whisper', async () => {
    const cfg = S.load();
    if (!hasKey(cfg)) return null;
    try {
      const line = await Chat.ask(cfg, null, { persona: cfg.persona, windowTitle: null });
      // 和用户主动对话走同一条路：推回页面，由 __onReply 显示气泡 + 念出来。
      // 返回 true 表示「已经推送过了」，页面据此不再补本地台词；
      // 失败/没 key 才返回 null，让页面用本地台词兜底。
      if (line && win && !win.isDestroyed()) {
        win.webContents.send('pet:reply', line);
        return true;
      }
      return null;
    } catch (e) {
      console.warn('[whisper]', e.message);
      return null;
    }
  });

  // 聊天窗口发消息
  ipcMain.handle('chat:send', async (_e, text) => {
    const img = pendingImage;
    const r = await doAsk(text, true, img);
    // 成功了才清；失败（401/超时/断网）保留，用户可以再点一次
    if (r && r.ok) pendingImage = null;
    return r;
  });
  ipcMain.on('chat:history', (e) => { e.returnValue = Chat.getHistory(); });
  ipcMain.on('chat:clear', () => { Chat.clearHistory(); });
  ipcMain.on('pet:closeChat', () => {
    if (chatWin && !chatWin.isDestroyed()) chatWin.close();
  });

  // ---- 轮盘 ----
  ipcMain.on('radial:choose', (_e, what) => {
    closeRadial();
    if (what === 'actions') openActions();
    else if (what === 'chat') openChat();
    else if (what === 'settings') openSettings();
  });

  // ---- 动作面板 ----
  ipcMain.on('actions:list', (e) => {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(SHARED, 'anim-config.json'), 'utf8'));
      const map = JSON.parse(fs.readFileSync(path.join(SHARED, 'anim-map.json'), 'utf8'));
      const names = {};
      for (const [n, id] of Object.entries(map)) names[id] = n;
      e.returnValue = JSON.stringify({ categories: cfg.categories || [], names });
    } catch (err) {
      e.returnValue = JSON.stringify({ categories: [], names: {} });
    }
  });

  ipcMain.on('actions:play', (_e, id) => {
    if (win && !win.isDestroyed()) win.webContents.send('pet:play', String(id || ''));
  });

  ipcMain.on('actions:random', () => {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(SHARED, 'anim-config.json'), 'utf8'));
      const all = [];
      for (const c of cfg.categories || []) for (const a of c.actions) all.push(a);
      if (!all.length) return;
      const id = all[Math.floor(Math.random() * all.length)];
      if (win && !win.isDestroyed()) win.webContents.send('pet:play', id);
    } catch (err) { /* ignore */ }
  });

  ipcMain.on('actions:idle', () => {
    if (win && !win.isDestroyed()) win.webContents.send('pet:idle');
  });

  ipcMain.on('actions:close', () => {
    if (actionsWin && !actionsWin.isDestroyed()) actionsWin.close();
  });

  // ---- 聊天框里的 📷 按钮 ----
  // 聊天窗先藏起来，否则它自己会被拍进截图里
  ipcMain.on('chat:hideForCapture', () => {
    if (chatWin && !chatWin.isDestroyed()) chatWin.hide();
  });

  ipcMain.on('chat:capture', () => {
    if (chatWin && !chatWin.isDestroyed()) chatWin.hide();
    // 让窗口真正消失再抓屏，否则可能抓到半透明残影
    setTimeout(() => { captureAndAsk(); }, 120);
  });

  // ---- 框选 ----
  ipcMain.on('region:cancel', () => { capturing = false; closeRegion(); });

  ipcMain.on('region:done', async (_e, rect) => {
    if (!regionCapture) { closeRegion(); return; }
    try {
      const img = Cap.cropDip(regionCapture.image, rect, regionCapture.scale);
      // 控制在 1024 以内，省 token 也省流量
      const sz = img.getSize();
      const maxSide = Math.max(sz.width, sz.height);
      const out = maxSide > 1024 ? img.resize({ width: Math.round(sz.width * 1024 / maxSide) }) : img;
      pendingImage = out.toDataURL();
    } catch (err) {
      console.error('[capture] 裁剪失败:', err.message);
    }
    capturing = false;
    closeRegion();
    openChat();
    if (chatWin && !chatWin.isDestroyed() && !chatWin.isVisible()) chatWin.show();
    if (chatWin && !chatWin.isDestroyed()) {
      chatWin.webContents.send('chat:imageReady');
    }
  });

  ipcMain.on('chat:pendingImage', (e) => { e.returnValue = pendingImage || ''; });
  ipcMain.on('chat:clearImage', () => { pendingImage = null; });

  // ---- 位置持久化 ----
  ipcMain.on('pet:rememberPos', (_e, x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    S.save({ lastX: Math.round(x), lastY: Math.round(y) });
  });

  // ---- 设置窗口 ----
  ipcMain.on('settings:load', (e) => {
    e.returnValue = S.load();
  });

  ipcMain.on('settings:save', (_e, json) => {
    let patch = {};
    try { patch = JSON.parse(json || '{}'); } catch (err) { return; }

    const before = S.load();
    const beforeW = before.petWidth;
    const beforeAuto = before.autoStart;

    const after = S.save(patch);

    // 开机自启：设置即生效，不需要重启
    if (after.autoStart !== beforeAuto) {
      S.applyAutoStart(after.autoStart);
    }

    // 尺寸变了要重建窗口（页面的 WIN_W 取自 innerWidth，必须重新加载）
    if (after.petWidth !== beforeW && win && !win.isDestroyed()) {
      const d = dims();
      const b = win.getBounds();
      win.setBounds({ x: b.x, y: b.y, width: d.w, height: d.h });
      win.reload();
    } else if (win && !win.isDestroyed()) {
      // 其它设置（透明度/频率）让页面自己重读
      win.webContents.send('pet:settingsChanged');
    }
  });

  // ---- 音色 ----
  ipcMain.on('tts:voices', (e, force) => {
    try { e.returnValue = Tts.listVoices(!!force); }
    catch (err) { e.returnValue = []; }
  });

  ipcMain.on('tts:openVoiceSettings', () => {
    // 直接跳到 Windows 的「语音」设置页
    shell.openExternal('ms-settings:speech').catch(() => {});
  });

  ipcMain.on('settings:close', () => {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
  });
}

// ---------------- 对话 ----------------

let chatWin = null;
let pendingImage = null;   // dataURL，发给 AI 后清空
let regionWin = null;
let regionCapture = null;  // { image, display, scale }
let regionResolve = null;

function hasKey(cfg) {
  const k = cfg || S.load();
  return !!(k.apiKey && String(k.apiKey).trim());
}

async function doAsk(text, toChat, image) {
  const cfg = S.load();
  if (!hasKey(cfg)) {
    return { ok: false, error: '还没填 DeepSeek API Key（托盘 → 设置 → 对话）' };
  }
  try {
    // 前台窗口标题只作为「主人现在在干嘛」的提示，不读内容
    let winTitle = null;
    if (cfg.windowContext !== false) {
      try { winTitle = await Win.describe(); } catch (e) { winTitle = null; }
    }
    const reply = await Chat.ask(cfg, text, {
      persona: cfg.persona,
      image: image || null,
      windowTitle: winTitle,
    });
    // 让她把这句话说出来（气泡 + 语音）
    if (win && !win.isDestroyed()) win.webContents.send('pet:reply', reply);
    return { ok: true, reply };
  } catch (e) {
    const msg = String(e && e.message || e);
    let human = msg;
    if (msg === 'NO_KEY') human = '还没填 API Key';
    else if (/401|403/.test(msg)) human = 'API Key 不对或已失效';
    else if (/abort/i.test(msg)) human = '请求超时';
    else if (/ENOTFOUND|EAI_AGAIN|fetch failed/.test(msg)) human = '连不上 DeepSeek，检查网络';
    console.warn('[chat]', msg);
    return { ok: false, error: human };
  }
}

/**
 * 截屏 → 框选 → 交给聊天窗口。
 * 截图必须在显示遮罩之前完成，否则会把遮罩拍进去。
 */
let capturing = false;

async function captureAndAsk() {
  // 抓屏是异步的，regionWin 要等 await 之后才赋上。
  // 只靠 regionWin 判空挡不住连点，得用独立标志。
  if (capturing) return;
  capturing = true;
  if (regionWin && !regionWin.isDestroyed()) { closeRegion(); }
  try {
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const got = await Cap.grabDisplay(display);
    regionCapture = got;

    const b = display.bounds;
    regionWin = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      frame: false,
      // ★ 必须透明。不透明的话整屏纯黑，用户根本看不到桌面，只能盲选。
      //   暗化由 region.html 里的 #bg（35% 黑）提供。
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'region-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    regionWin.setAlwaysOnTop(true, 'screen-saver');
    regionWin.loadFile(path.join(__dirname, 'region.html'));
    regionWin.once('ready-to-show', () => {
      regionWin.show();
      regionWin.focus();
    });
    regionWin.on('closed', () => { regionWin = null; regionCapture = null; capturing = false; });
  } catch (e) {
    capturing = false;
    console.error('[capture]', e.message);
    if (win && !win.isDestroyed()) win.webContents.send('pet:reply', '截图失败了…');
  }
}

function closeRegion() {
  if (regionWin && !regionWin.isDestroyed()) regionWin.close();
  regionWin = null;
  regionCapture = null;
}

function openChat() {
  if (chatWin && !chatWin.isDestroyed()) {
    chatWin.show();
    chatWin.focus();
    return;
  }
  chatWin = new BrowserWindow({
    width: 380,
    height: 520,
    resizable: true,
    minimizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: '#0B1220',
    show: false,
    title: '和小鱼说话',
    webPreferences: {
      preload: path.join(__dirname, 'chat-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  chatWin.loadFile(path.join(__dirname, 'chat.html'));
  chatWin.once('ready-to-show', () => chatWin.show());
  chatWin.on('closed', () => { chatWin = null; });
}

// ---------------- 长按轮盘 ----------------

let radialWin = null;

function openRadial() {
  if (radialWin && !radialWin.isDestroyed()) { radialWin.close(); radialWin = null; }
  if (!win || win.isDestroyed()) return;

  // 以宠物窗口中心为圆心，开一个透明方块放轮盘
  const b = win.getBounds();
  const size = 340;
  let x = Math.round(b.x + b.width / 2 - size / 2);
  let y = Math.round(b.y + b.height / 2 - size / 2);

  // 别让轮盘跑出屏幕
  const d = screen.getDisplayNearestPoint({ x: b.x, y: b.y });
  const wa = d.workArea;
  x = Math.max(wa.x, Math.min(wa.x + wa.width - size, x));
  y = Math.max(wa.y, Math.min(wa.y + wa.height - size, y));

  radialWin = new BrowserWindow({
    x, y, width: size, height: size,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'radial-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  radialWin.setAlwaysOnTop(true, 'screen-saver');
  radialWin.loadFile(path.join(__dirname, 'radial.html'));
  radialWin.webContents.on('did-fail-load', (_e, c, d) => console.error('[radial] load fail', c, d));
  radialWin.once('ready-to-show', () => {
    console.log('[radial] ready', JSON.stringify(radialWin && radialWin.getBounds()));
    if (radialWin) { radialWin.show(); radialWin.focus(); }
  });
  // 不要靠 blur 关闭：窗口刚显示时很容易立刻失焦，会「一闪而过」。
  // 取消靠页面里的「点空白处」和 Esc。
  radialWin.on('closed', () => { radialWin = null; });
}

function closeRadial() {
  if (radialWin && !radialWin.isDestroyed()) radialWin.close();
  radialWin = null;
}

// ---------------- 动作面板 ----------------

let actionsWin = null;

function openActions() {
  if (actionsWin && !actionsWin.isDestroyed()) {
    actionsWin.show();
    actionsWin.focus();
    return;
  }
  actionsWin = new BrowserWindow({
    width: 400,
    height: 600,
    resizable: true,
    minimizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: '#0B1220',
    show: false,
    title: '想让她做什么？',
    webPreferences: {
      preload: path.join(__dirname, 'actions-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  actionsWin.loadFile(path.join(__dirname, 'actions.html'));
  actionsWin.once('ready-to-show', () => actionsWin.show());
  actionsWin.on('closed', () => { actionsWin = null; });
}

// ---------------- 设置窗口 ----------------

let settingsWin = null;

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 380,
    height: 720,
    resizable: false,
    minimizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: '#0B1220',
    show: false,
    title: '小鱼 · 设置',
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

// ---------------- 托盘 ----------------

function createTray() {
  let img = nativeImage.createEmpty();
  const iconPath = path.join(__dirname, 'icon.png');
  try {
    const i = nativeImage.createFromPath(iconPath);
    if (!i.isEmpty()) img = i.resize({ width: 16, height: 16 });
  } catch (e) { /* 没图标也能跑 */ }

  tray = new Tray(img);
  tray.setToolTip('小鱼桌宠');

  function rebuildTrayMenu() {
    const cur = S.load();
    const menu = Menu.buildFromTemplate([
      {
        label: '显示 / 隐藏',
        click: () => { if (win && !win.isDestroyed()) win.isVisible() ? win.hide() : win.show(); },
      },
      { type: 'separator' },
      { label: '想让她做什么…', click: () => openActions() },
      { label: '截图提问…', click: () => captureAndAsk() },
      { label: '设置…', click: () => openSettings() },
      {
        label: '开机自启',
        type: 'checkbox',
        checked: !!cur.autoStart,
        click: (item) => {
          S.save({ autoStart: !!item.checked });
          S.applyAutoStart(!!item.checked);
          rebuildTrayMenu();
        },
      },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
  }
  tray._rebuild = rebuildTrayMenu;
  rebuildTrayMenu();
  tray.on('click', () => {
    if (win && !win.isDestroyed()) win.isVisible() ? win.hide() : win.show();
  });
}

// ---------------- 生命周期 ----------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win && !win.isDestroyed()) win.show(); });

  app.whenReady().then(() => {
    S.syncAutoStartOnBoot();
    registerAppProtocol();
    regIpc();
    createWindow();
    createTray();
  });

  app.on('window-all-closed', () => { /* 托盘常驻 */ });
  app.on('before-quit', () => { quitting = true; });
}
