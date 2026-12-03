/* ============================================================
 * 小鱼桌宠 · 渲染与交互
 *
 * 视频：640x360 VP9-alpha，角色实际只在中间一块区域活动。
 *   16 个动作实测全局包围盒：x 0.281~0.666，y 0.128~0.917
 *
 * 窗口大小 = 裁剪区，所以窗口本身就贴着角色，
 * 点哪儿都是她，气泡正好在她头顶。
 *
 * 透明：两套着色器
 *   1) 原生 alpha 直通（AlphaMode=1，Chromium 支持）
 *   0) 亮度抠图（部分设备 WebView 把 alpha 解成黑底时的兜底）
 *   启动时探测，自动选。
 * ============================================================ */
(function () {
  'use strict';

  // 宿主桥：
  //   Android → Java 注入的 window.AndroidPet
  //   PC      → preload 暴露的 window.PetHost
  var N = (typeof window.AndroidPet !== 'undefined') ? window.AndroidPet
        : (typeof window.PetHost !== 'undefined') ? window.PetHost
        : null;

  // ★ 单位约定（踩过坑）：
  //   原生桥给的一切尺寸/坐标都是「设备像素」（px），
  //   而页面布局用的是「CSS px」，两者差一个 density（这台机器 2.625）。
  //   所有给 CSS / canvas 用的值都要除以 DPR；所有回传给原生 moveTo 的要乘回去。
  // DPR = 桥接坐标 → CSS px 的换算比
  //   Android：桥给的是设备像素，DPR = density（2.625）
  //   PC：Electron 的窗口坐标本来就是 DIP，DPR = 1
  var DPR = N ? N.getDensity() : 1;
  if (!DPR || DPR <= 0) DPR = 1;

  // CDPR = canvas 背板像素比，只影响清晰度，不参与任何坐标换算
  var CDPR = window.devicePixelRatio || 1;
  if (!CDPR || CDPR <= 0) CDPR = 1;

  var SCR_W = N ? N.getScreenWidth() / DPR : window.innerWidth;   // CSS px
  var SCR_H = N ? N.getScreenHeight() / DPR : window.innerHeight; // CSS px
  // 窗口自身尺寸以 innerWidth/innerHeight 为准：
  // 主进程 getBounds() 在创建瞬间会偏 4px（实测 224 vs 220），用它会导致内容横向溢出
  var WIN_W = window.innerWidth;
  var WIN_H = window.innerHeight;
  var CHAR_W = 0, CHAR_H = 0;

  // 裁剪区（相对整帧）。
  // 16 个代表性动作实测的全局包围盒：x 0.281~0.666，y 0.128~0.917
  // 这里各留一点余量，保证「被落叶淹没」这种大范围动作也不被切边。
  // 114 个动作逐个抽 5 帧、求 alpha 非零像素的并集：
  //   x 0.2531 ~ 0.7000    y 0.1278 ~ 0.9222
  // 各留 ~0.008 余量给插值和边缘半透明像素。
  // 四周都留足余量：贴屏边、拖动、快速摆头时都不会被窗口边缘切到
  var CX0 = 0.225, CX1 = 0.725, CY0 = 0.095, CY1 = 0.945;

  var SET = {
    actMul: 1, talkMul: 1, alpha: 1,
    edgeHide: false, ttsOn: 0, ttsRate: 1, hoverReact: true, petWidth: 160,
  };

  function readSettings() {
    if (!N) return;
    try {
      var p = String(N.getSettings()).split('|');
      SET.actMul = parseFloat(p[0]) || 1;
      SET.talkMul = parseFloat(p[1]) || 1;
      SET.alpha = parseFloat(p[2]) || 1;
      SET.edgeHide = p[3] === '1';
      SET.ttsOn = parseInt(p[4], 10) === 1 ? 1 : 0;
      SET.ttsRate = parseFloat(p[5]) || 1;
      SET.hoverReact = p[6] === undefined ? true : p[6] === '1';
      SET.petWidth = parseFloat(p[7]) || 160;
    } catch (e) {}
  }
  readSettings();

  // 原生是否接管了拖动/点击/长按（见 PetService.attachNativeDrag）
  var NATIVE_DRAG = false;
  try { NATIVE_DRAG = !!(N && N.hasNativeDrag && N.hasNativeDrag()); } catch (e) {}

  var POOL = { idle: [], turn: [], drag: [], clicks: [], whisper: [], workStatus: [], moves: [], categories: [] };
  try { if (N) POOL = JSON.parse(N.getAnimConfig()); } catch (e) {}

  // 兜底：配置读不到时至少能待机 + 能点，不至于完全不显示
  if (!POOL.idle || !POOL.idle.length) POOL.idle = ['a062'];
  if (!POOL.drag || !POOL.drag.length) POOL.drag = ['a106'];
  if (!POOL.clicks || !POOL.clicks.length) POOL.clicks = ['a083'];
  if (!POOL.categories || !POOL.categories.length) {
    POOL.categories = [{ id: 'all', weight: 10, actions: ['a062'] }];
  }

  function pick(a) { return (a && a.length) ? a[(Math.random() * a.length) | 0] : null; }

  // 资产 URL：用 URL API 做归一化。
  // 走 ../webm 这种字面路径时，WebView 的 asset 处理器不做 .. 归一化，会 404。
  // new URL() 会把它规整成 file:///android_asset/webm/aNNN.webm。
  function assetUrl(rel) {
    try {
      return new URL('../' + rel, location.href).href;
    } catch (e) {
      return '../' + rel;
    }
  }

  var stage = document.getElementById('stage');
  var petBody = document.getElementById('petBody');
  var video = document.getElementById('v');
  var canvas = document.getElementById('cv');
  var bubble = document.getElementById('bubble');

  // 窗口 = 角色高度 + 头顶气泡留白（Java 端按同一比例算的）
  // 裁剪区宽高比：x 0.265~0.680（0.415*640）、y 0.110~0.930（0.82*360）
  // 必须跟着上面的 CX0/CX1/CY0/CY1 走，别再写死一份数字
  var CHAR_ASPECT = (CX1 - CX0) * 640 / ((CY1 - CY0) * 360);


  // ---------- 固定窗口 ----------
  // 曾经试过「每个动作用自己的包围盒改窗口大小」，真机上表现为窗口忽大忽小、
  // 移动时还会抖，观感很差。透明区本来也点不到，省那点面积不划算。
  // 现在统一用覆盖全部动作的裁剪框，窗口尺寸固定。
  //
  // 设置里的「大小」= 角色显示的宽度（CSS px）。
  // 角色在各动作里宽度基本一致（约 0.335 帧宽），窗口按统一框换算：
  //   窗口宽 = 角色宽 / 0.335 * 0.5（统一框宽 0.5 帧宽）
  var BUBBLE_H = 72;       // 头顶气泡留白，和 main.js 保持一致
  var curBox = [CX0, CX1, CY0, CY1];

  function layoutFixed() {
    var cw, ch;

    if (N && N.resize) {
      // PC：窗口尺寸由我们按「角色大小」算出来，再让主进程照着改
      var roleW = Math.max(60, Math.min(500, SET.petWidth || 160));
      cw = Math.round(roleW / 0.335 * 0.5);
      ch = Math.round(cw / CHAR_ASPECT);
      try { N.resize(cw, ch + BUBBLE_H); } catch (e) {}
    } else {
      // Android：窗口尺寸由 Java 外壳决定，页面只能铺满实际视口，
      // 不能自己算一个尺寸，否则内容和窗口对不上（会被裁或留白）。
      cw = Math.max(1, window.innerWidth);
      ch = Math.max(1, Math.min(window.innerHeight, cw / CHAR_ASPECT));
    }

    WIN_W = cw;
    WIN_H = ch + BUBBLE_H;
    CHAR_W = cw;
    CHAR_H = ch;

    petBody.style.width = cw + 'px';
    petBody.style.height = ch + 'px';

    canvas.width = Math.max(1, Math.round(cw * CDPR));
    canvas.height = Math.max(1, Math.round(ch * CDPR));
    if (gl) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform4f(uCrop, curBox[0], curBox[2], curBox[1], curBox[3]);
    }
  }

  // 窗口被系统改尺寸时（比如用户换缩放），只重排不反向通知，避免死循环
  window.addEventListener('resize', function () {
    applyPos();
  });

  // ---------- WebGL ----------
  var gl = null, prog = null, tex = null;
  var uMode = null, uBoost = null, uCrop = null;
  var NATIVE_ALPHA = true;
  var ready = false, glReady = false;

  function initGL() {
    gl = canvas.getContext('webgl', {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: false,
      preserveDrawingBuffer: true
    });
    if (!gl) return false;

    var vs = 'attribute vec2 a;varying vec2 v;' +
             'void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}';

    var fs = [
      'precision mediump float;',
      'uniform sampler2D uTex;',
      'uniform float uMode;',      // 1 = 原生 alpha，0 = 亮度抠图
      'uniform float uBoost;',
      'uniform vec4 uCrop;',       // x0,y0,x1,y1（y 已翻转）
      'varying vec2 v;',
      'void main(){',
      '  vec2 uv = vec2(mix(uCrop.x, uCrop.z, v.x), mix(uCrop.y, uCrop.w, 1.0 - v.y));',
      '  vec4 c = texture2D(uTex, uv);',
      '  if(uMode > 0.5){',
      '    // VP9 alpha 的边缘像素颜色和 alpha 对不上，会露出一圈彩色杂点。',
      '    // 这里对 alpha 做一次「侵蚀」：把 0.12 以下的半透明像素清掉，',
      '    // 0.12~0.42 之间平滑过渡，轮廓收缩约 1px，杂点随之消失。',
      '    // 阈值不能太高：呆毛那种细茎 alpha 本来就低，削狠了会和头断开',
      '    float a = smoothstep(0.04, 0.18, c.a) * uBoost;',
      '    gl_FragColor = vec4(c.rgb, a);',
      '  } else {',
      '    float l = max(c.r, max(c.g, c.b));',
      '    float a = smoothstep(0.02, 0.22, l);',
      '    gl_FragColor = vec4(c.rgb, a * uBoost);',
      '  }',
      '}'
    ].join('\n');

    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.log('shader: ' + gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    }
    var v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return false;
    prog = gl.createProgram();
    gl.attachShader(prog, v);
    gl.attachShader(prog, f);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);

    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // 视频帧 → 纹理时按预乘 alpha 上传，配合 premultipliedAlpha:true 才不会发暗
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    uMode = gl.getUniformLocation(prog, 'uMode');
    uBoost = gl.getUniformLocation(prog, 'uBoost');
    uCrop = gl.getUniformLocation(prog, 'uCrop');

    canvas.width = Math.max(1, Math.round(CHAR_W * CDPR));
    canvas.height = Math.max(1, Math.round(CHAR_H * CDPR));
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
    return true;
  }

  // alpha 探测：直接读 WebGL framebuffer 的 4 个角。
  // 不用 2D canvas 的 getImageData —— file:// 下视频会污染画布，读像素直接抛 DOMException。
  var alphaProbed = false;

  function detectAlphaFromGL() {
    if (alphaProbed || !gl) return;
    var w = canvas.width, h = canvas.height;
    if (w < 8 || h < 8) return;
    try {
      var px = new Uint8Array(4);
      var pts = [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]];
      var trans = 0;
      for (var i = 0; i < pts.length; i++) {
        gl.readPixels(pts[i][0], pts[i][1], 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        if (px[3] < 60) trans++;
      }
      alphaProbed = true;
      NATIVE_ALPHA = trans >= 3;
      console.log('alpha probe(gl): ' + trans + '/4 transparent -> native=' + NATIVE_ALPHA);
    } catch (e) {
      console.log('alpha probe(gl) err: ' + e);
      alphaProbed = true;
      NATIVE_ALPHA = false;
    }
  }

  function drawFrame() {
    if (!ready) return;
    // videoWidth==0 说明这一帧还没解出来，别急着 texImage2D（会 INVALID_VALUE）
    if (!video.videoWidth) return;
    if (!glReady) { glReady = initGL(); if (!glReady) return; }
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch (e) { return; }
    gl.uniform1f(uMode, NATIVE_ALPHA ? 1 : 0);
    gl.uniform1f(uBoost, SET.alpha > 1 ? Math.min(1.5, SET.alpha) : 1);
    gl.uniform4f(uCrop, curBox[0], curBox[2], curBox[1], curBox[3]);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!alphaProbed) detectAlphaFromGL();
  }

  // ---------- 视频 ----------
  var curId = '';

  function play(id) {
    if (!id) return;

    // 同一个动作再点一次：从头重播，而不是「没反应」
    if (id === curId) {
      try { video.currentTime = 0; video.play(); } catch (e) {}
      return;
    }

    curId = id;
    // 只有待机动作循环；其余播一遍就回待机，
    // 否则点一下她会把同一个动作循环 9~24 秒
    video.loop = POOL.idle && POOL.idle.indexOf(id) >= 0;
    video.src = assetUrl('webm/' + id + '.webm');
    video.load();
  }

  video.addEventListener('loadeddata', function () {
    ready = true;
    console.log('video ready: ' + curId + ' ' + video.videoWidth + 'x' + video.videoHeight);
    video.play().catch(function (e) { console.log('play rejected: ' + e); });
  });

  video.addEventListener('ended', function () {
    if (dragging) return;              // 拖拽时别中途切回待机
    var i = pick(POOL.idle);
    if (i && i !== curId) play(i);
  });

  video.addEventListener('error', function () {
    var err = video.error;
    console.log('video error: ' + curId
      + ' code=' + (err ? err.code : -1)
      + ' msg=' + (err ? err.message : '')
      + ' src=' + video.currentSrc
      + ' netState=' + video.networkState);
  });

  // ---------- 物理 ----------
  // 无重力：她被丢在哪儿就待在哪儿（用户明确要求，和参考 APK 一致）
  // 甩出去时只有一点惯性，很快停住，不会往下掉。
  var PHY = { g: 0, friction: 0.86, throwK: 0.9, stopEps: 4 };
  var px = N ? (N.getX() / DPR) : 0;   // CSS px（逻辑位置，始终在屏幕内）
  var py = N ? (N.getY() / DPR) : 0;   // CSS px
  // 贴边半隐：px 不动，只把这个偏移加到实际窗口位置上，
  // 这样「她到底在屏幕哪一格」始终是干净的，取消半隐直接归零即可。
  var edgeOff = 0, edgeOffTarget = 0;
  var lastTouchAt = Date.now();

  // 自己走路的状态。走路期间必须暂停 physics，否则两边同时改 px 会打架，
  // 表现就是「动一下又闪回去」。
  var walking = false;
  var walkSeq = 0;
  function cancelWalk() { walkSeq++; walking = false; }
  var vx = 0, vy = 0;
  var dragging = false;

  // ---------- 多显示器 ----------
  // px/py 是窗口左上角的「绝对屏幕坐标」（DIP，虚拟桌面坐标系）。
  // DS 里是每块屏的 workArea，跨屏移动时按光标所在那块钳制。
  var DS = [];
  try {
    if (N && N.getDisplays) {
      var dd = N.getDisplays();
      // Android 的 JavascriptInterface 只能返回基本类型，所以给的是 JSON 字符串
      if (typeof dd === 'string') dd = JSON.parse(dd);
      if (dd && dd.displays && dd.displays.length) DS = dd.displays;
    }
  } catch (e) {}
  if (!DS.length) {
    DS = [{ id: '0', wa: { x: 0, y: 0, w: SCR_W, h: SCR_H } }];
  }

  /** 找某个点属于哪块屏；不在任何屏内就取最近的 */
  function dispAt(cx, cy) {
    var i, d, best = DS[0], bd = Infinity;
    for (i = 0; i < DS.length; i++) {
      d = DS[i].wa;
      if (cx >= d.x && cx <= d.x + d.w && cy >= d.y && cy <= d.y + d.h) return d;
    }
    for (i = 0; i < DS.length; i++) {
      d = DS[i].wa;
      var dx = Math.max(d.x - cx, 0, cx - (d.x + d.w));
      var dy = Math.max(d.y - cy, 0, cy - (d.y + d.h));
      var dist = dx * dx + dy * dy;
      if (dist < bd) { bd = dist; best = d; }
    }
    return best;
  }

  /** 当前窗口中心落在哪块屏 */
  function hereDisp() {
    return dispAt(px + WIN_W / 2, py + WIN_H / 2);
  }

  /** 所有显示器 workArea 的并集矩形（可能包含屏间空隙，但足够防止拖丢） */
  function unionRect() {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < DS.length; i++) {
      var d = DS[i].wa;
      if (d.x < x0) x0 = d.x;
      if (d.y < y0) y0 = d.y;
      if (d.x + d.w > x1) x1 = d.x + d.w;
      if (d.y + d.h > y1) y1 = d.y + d.h;
    }
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function clampX(x) {
    // 拖动中：只限制在虚拟桌面并集内，允许跨屏自由移动
    if (dragging) {
      var u = unionRect();
      var hi = u.x1 - WIN_W;
      if (hi < u.x0) return u.x0;
      return Math.max(u.x0, Math.min(hi, x));
    }
    // 非拖动（自己走、甩出去）：按所在屏钳制
    var d = dispAt(x + WIN_W / 2, py + WIN_H / 2);
    var h2 = d.x + d.w - WIN_W;
    if (h2 < d.x) return d.x;
    return Math.max(d.x, Math.min(h2, x));
  }

  function clampY(y) {
    if (dragging) {
      var u = unionRect();
      var hi = u.y1 - WIN_H;
      if (hi < u.y0) return u.y0;
      return Math.max(u.y0, Math.min(hi, y));
    }
    var d = dispAt(px + WIN_W / 2, y + WIN_H / 2);
    var h2 = d.y + d.h - WIN_H;
    if (h2 < d.y) return d.y;
    return Math.max(d.y, Math.min(h2, y));
  }

  /** 松手后：如果窗口完全不在任何屏里，吸到最近的那块 */
  function settleOnDisplay() {
    var cx = px + WIN_W / 2, cy = py + WIN_H / 2;
    for (var i = 0; i < DS.length; i++) {
      var d = DS[i].wa;
      if (cx >= d.x && cx <= d.x + d.w && cy >= d.y && cy <= d.y + d.h) return;  // 在屏里，不动
    }
    var t = dispAt(cx, cy);
    if (!t) return;
    px = Math.max(t.x, Math.min(t.x + t.w - WIN_W, px));
    py = Math.max(t.y, Math.min(t.y + t.h - WIN_H, py));
    applyPos();
  }
  function applyPos() {
    px = clampX(px);
    py = clampY(py);
    // 回给原生的是设备像素；edgeOff 只影响画面，不影响逻辑坐标
    if (N) N.moveTo(Math.round((px + edgeOff) * DPR), Math.round(py * DPR));
  }

  var lastT = 0;
  function physics(ts) {
    var dt = lastT ? Math.min(0.05, (ts - lastT) / 1000) : 0.016;
    lastT = ts;
    if (dragging || walking || dt <= 0) return;

    // 没有重力：只有甩出去的余速，指数衰减到停
    if (Math.abs(vx) < PHY.stopEps && Math.abs(vy) < PHY.stopEps) {
      if (vx || vy) { vx = 0; vy = 0; }
      return;
    }
    var k = Math.pow(PHY.friction, dt * 60);
    px += vx * dt;
    py += vy * dt;
    vx *= k;
    vy *= k;

    // 撞到屏幕边缘：反向并衰减，不再调用 applyPos 之前就被 clamp 吃掉
    // 撞到「当前显示器」的边缘就反弹（跨屏时以所在屏为准）
    var dEdge = hereDisp();
    if (px <= dEdge.x || px >= dEdge.x + dEdge.w - WIN_W) {
      px = clampX(px);
      vx = -vx * 0.5;
    }
    if (py <= dEdge.y || py >= dEdge.y + dEdge.h - WIN_H) {
      py = clampY(py);
      vy = -vy * 0.5;
    }
    applyPos();
  }

  // ---------- 交互 ----------
  var downX = 0, downY = 0, downPx = 0, downPy = 0;
  var lastX = 0, lastY = 0, lastMT = 0;
  var longTimer = 0, longFired = false, movedEnough = false;
  var lastTapAt = 0, tapTimer = 0;

  function onDown(x, y) {
    lastTouchAt = Date.now();
    edgeOffTarget = 0;
    cancelWalk();          // 一按下就停止自己走路，否则会跟拖动抢坐标
    dragging = true;
    movedEnough = false;
    longFired = false;
    downX = x; downY = y;
    downPx = px; downPy = py;
    vx = 0; vy = 0;
    lastX = x; lastY = y; lastMT = Date.now();

    var d = pick(POOL.drag);
    if (d) play(d);

    // 长按 600ms → 轮盘（动作 / 聊天 / 设置）
    longTimer = setTimeout(function () {
      longFired = true;
      if (N) N.openPanel('radial');
    }, 600);
  }

  function onMove(x, y) {
    if (!dragging) return;
    var dx = x - downX, dy = y - downY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      movedEnough = true;
      if (longTimer) { clearTimeout(longTimer); longTimer = 0; }
    }
    px = clampX(downPx + dx);
    py = clampY(downPy + dy);
    applyPos();

    var now = Date.now(), dt = now - lastMT;
    if (dt > 6) {
      vx = (x - lastX) / dt * 1000 * 0.5;
      vy = (y - lastY) / dt * 1000 * 0.5;
      lastX = x; lastY = y; lastMT = now;
    }
  }

  function onUp(x, y) {
    if (!dragging) return;
    dragging = false;
    settleOnDisplay();       // 松手后才按显示器吸附
    if (longTimer) { clearTimeout(longTimer); longTimer = 0; }

    if (!movedEnough && !longFired) {
      var now = Date.now();
      if (now - lastTapAt < 300) {
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = 0; }
        lastTapAt = 0;
        onDoubleTap();
      } else {
        lastTapAt = now;
        tapTimer = setTimeout(function () {
          tapTimer = 0;
          lastTapAt = 0;
          onTap();
        }, 300);
      }
    } else {
      if (Math.abs(vx) > 1400) vx = 1400 * Math.sign(vx);
      if (Math.abs(vy) > 1800) vy = 1800 * Math.sign(vy);
    }

    if (N) N.rememberPos(Math.round(px * DPR), Math.round(py * DPR));

    setTimeout(function () {
      if (!dragging) {
        var i = pick(POOL.idle);
        if (i) play(i);
      }
    }, 200);
  }

  // 统一用 Pointer 事件 + 指针捕获：
  //   1) 坐标一律 screenX/screenY —— 窗口自己在动，clientX 会反向变化导致来回拉扯
  //   2) setPointerCapture 保证鼠标甩出窗口也能收到 up，否则 dragging 卡在 true，
  //      她会永远悬在半空、点不动
  function bindPointer(el) {
    function pd(e) {
      if (e.button !== undefined && e.button !== 0) return;  // 只认左键
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      onDown(e.screenX, e.screenY);
      e.preventDefault();
    }
    function pm(e) {
      if (!dragging) return;
      onMove(e.screenX, e.screenY);
      e.preventDefault();
    }
    function pu(e) {
      try { el.releasePointerCapture(e.pointerId); } catch (err) {}
      onUp(e.screenX, e.screenY);
    }

    // 鼠标移进窗口：先从半隐状态出来；开了「悬停反应」就转头看她
    var lastHoverAt = 0;
    el.addEventListener('pointerenter', function () {
      lastTouchAt = Date.now();
      edgeOffTarget = 0;
      if (!SET.hoverReact || dragging) return;
      var now = Date.now();
      if (now - lastHoverAt < 8000) return;
      lastHoverAt = now;
      var t = pick(POOL.turn);
      if (t) play(t);
    });
    el.addEventListener('pointerleave', function () {
      lastTouchAt = Date.now();
    });

    if (window.PointerEvent) {
      el.addEventListener('pointerdown', pd);
      el.addEventListener('pointermove', pm);
      el.addEventListener('pointerup', pu);
      el.addEventListener('pointercancel', pu);
    } else {
      // 极老的 WebView 兜底
      el.addEventListener('touchstart', function (e) {
        var t = e.touches[0];
        onDown(t.screenX, t.screenY);
        e.preventDefault();
      }, { passive: false });
      el.addEventListener('touchmove', function (e) {
        var t = e.touches[0];
        onMove(t.screenX, t.screenY);
        e.preventDefault();
      }, { passive: false });
      el.addEventListener('touchend', function (e) {
        var t = e.changedTouches[0];
        onUp(t.screenX, t.screenY);
        e.preventDefault();
      }, { passive: false });
      el.addEventListener('mousedown', function (e) { onDown(e.screenX, e.screenY); });
      window.addEventListener('mousemove', function (e) { onMove(e.screenX, e.screenY); });
      window.addEventListener('mouseup', function (e) { onUp(e.screenX, e.screenY); });
    }

    // 兜底：窗口失焦 / 页面隐藏时强制结束拖动，避免 dragging 卡死
    function bail() {
      if (dragging) { dragging = false; vx = 0; vy = 0; }
    }
    window.addEventListener('blur', bail);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) bail();
    });
  }
  if (!NATIVE_DRAG) {
    // 桌面浏览器 / 旧的 JS 拖动路径
    bindPointer(stage);
  }

  // ---------- 说话 ----------
  var bubbleTimer = 0;
  function say(text, ms) {
    if (!text) return;
    bubble.textContent = text;
    bubble.classList.add('on');
    if (bubbleTimer) clearTimeout(bubbleTimer);
    var dur = ms || Math.max(2600, Math.min(9000, 900 + text.length * 240));
    bubbleTimer = setTimeout(function () { bubble.classList.remove('on'); }, dur);
  }

  function speak(text) {
    if (!SET.ttsOn || !N || !N.speak) return;
    try { N.speak(text); } catch (e) {}
  }

  var LOCAL = [
    '主人今天也在忙呀…', '要不要休息一下眼睛？', '我一直在这里哦。',
    '有点想吃东西了…', '这个屏幕好大，我可以到处跑。', '你今天心情怎么样？',
    '唔…刚才在想事情。', '别一直盯着我啦。', '要不要摸摸我？',
    '外面天气好吗？', '我偷偷睡了一会儿。', '你在写什么呀？',
    '陪我说说话嘛。', '有点困了…', '我很乖的。', '嗯…这里好暖和。',
    '你手好凉，多穿点。', '刚才有人路过吗？'
  ];
  function localLine() { return LOCAL[(Math.random() * LOCAL.length) | 0]; }

  // ---------- 行为 ----------
  // ---------------- 原生拖动回调（PetService 调） ----------------
  // 位置单位：设备像素 → 转成 CSS px
  window.__petDown = function () {
    dragging = true;
    vx = 0; vy = 0;
    var d = pick(POOL.drag);
    if (d) play(d);
  };

  window.__petTap = function () {
    dragging = false;
    onTap();
  };

  window.__petRelease = function (devX, devY, velX, velY) {
    dragging = false;
    px = clampX(devX / DPR);
    py = clampY(devY / DPR);
    vx = (velX || 0) / DPR;
    vy = (velY || 0) / DPR;
    applyPos();
    setTimeout(function () {
      if (!dragging) {
        var i = pick(POOL.idle);
        if (i) play(i);
      }
    }, 200);
    // 松手后恢复物理：重力会把她拉回地面
    lastT = 0;
  };

  function onTap() {
    var a = pick(POOL.clicks);
    if (a) play(a);
    say(localLine());
  }

  function onDoubleTap() {
    lastTouchAt = Date.now();
    edgeOffTarget = 0;
    // 双击一律进对话窗口；没配 Key 也能开，里面会提示去设置
    if (N && N.openPanel) { N.openPanel('chat'); return; }
    say('诶？你点了我两下～');
  }

  var nextActAt = 0, nextTalkAt = 0;

  function scheduleAct() {
    var base = 9000 + Math.random() * 15000;
    nextActAt = Date.now() + base / Math.max(0.2, SET.actMul);
  }
  function scheduleTalk() {
    var base = 70000 + Math.random() * 110000;
    nextTalkAt = Date.now() + base / Math.max(0.2, SET.talkMul);
  }

  /**
   * 自己走一段。比原来「直线平移」自然：
   *   - 先转向（播转圈动作），有犹豫感
   *   - 路径带轻微上下起伏（bob），像真的在迈步
   *   - 到了之后有一定概率接着走，形成「溜达两圈」
   *   - 也可能中途停一下，看看别处
   * @param {number} depth 连走层数，防止无限递归
   */
  function doWalk(depth) {
    if (dragging || depth > 2) return;
    if (walking) return;
    var mySeq = ++walkSeq;
    walking = true;

    var d = hereDisp();
    var mv = POOL.moves[(Math.random() * POOL.moves.length) | 0] || null;
    var scale = WIN_W / 462;
    var baseDist = mv ? (mv.minDist + Math.random() * (mv.maxDist - mv.minDist)) : 120;
    var dist = baseDist * scale;

    // 先挑个方向：优先朝屏幕内侧，避免一直顶边
    var roomL = px - d.x;
    var roomR = (d.x + d.w - WIN_W) - px;
    var dir;
    if (roomL < dist && roomR < dist) dir = Math.random() < 0.5 ? -1 : 1;
    else if (roomL < dist) dir = 1;
    else if (roomR < dist) dir = -1;
    else dir = Math.random() < 0.5 ? -1 : 1;

    var target = clampX(px + dir * dist);
    if (Math.abs(target - px) < 3) {          // 实在动不了
      if (depth === 0) play(pick(POOL.idle));
      return;
    }

    // 30% 概率先「转个身」再走，看起来像在犹豫
    var hesitate = Math.random() < 0.3;
    if (hesitate && POOL.turn && POOL.turn.length) {
      play(pick(POOL.turn));
    }

    var from = px;
    var dur = 1400 + Math.abs(target - from) * 2.0 + Math.random() * 800;
    var startDelay = hesitate ? 520 : 0;
    var start = Date.now() + startDelay;

    // 走之前播移动动作；犹豫时先演转圈
    if (!hesitate) {
      if (mv && mv.id) play(mv.id);
      else if (POOL.moves.length) play((POOL.moves[0] || {}).id);
    } else {
      setTimeout(function () {
        if (mySeq !== walkSeq || dragging) return;
        if (mv && mv.id) play(mv.id);
      }, startDelay);
    }

    (function step() {
      // 被取消（用户按下鼠标 / 新的走动覆盖）就停，绝不继续改坐标
      if (mySeq !== walkSeq || dragging) { walking = false; return; }

      var now = Date.now();
      if (now < start) { requestAnimationFrame(step); return; }

      var k = Math.min(1, (now - start) / dur);
      var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;   // ease-in-out

      // 纯平移：整只宠物作为一个整体挪过去，y 不动
      px = from + (target - from) * e;
      applyPos();

      if (k < 1) {
        requestAnimationFrame(step);
      } else {
        walking = false;
        // 40% 概率接着再走一段，形成「溜达两圈」
        if (Math.random() < 0.4) setTimeout(function () {
          if (!dragging) doWalk(depth + 1);
        }, 400 + Math.random() * 700);
      }
    })();
  }

  function doAct() {
    scheduleAct();
    if (dragging) return;

    if (Math.random() < 0.34 && POOL.moves && POOL.moves.length) {
      doWalk(0);
      return;
    }

    var cats = POOL.categories || [];
    var total = 0, i;
    for (i = 0; i < cats.length; i++) total += cats[i].weight;
    if (total <= 0) return;
    var v = Math.random() * total;
    for (i = 0; i < cats.length; i++) {
      v -= cats[i].weight;
      if (v <= 0) {
        var act = pick(cats[i].actions);
        if (act) play(act);
        break;
      }
    }
  }

  function doWhisper() {
    scheduleTalk();
    if (dragging) return;
    var w = pick(POOL.whisper);
    if (w) play(w);
    if (N && N.hasKey && N.hasKey()) {
      try {
        var r = N.whisper();
        if (r && r.then) {
          // 主进程返回 true = 已推送（气泡和语音都走 __onReply），这里啥也别做；
          // 只有 null/undefined 才是真失败，才用本地台词兜底。
          r.then(function (sent) { if (!sent) say(localLine()); },
                 function () { say(localLine()); });
          return;
        }
      } catch (e) {}
    }
    say(localLine());
  }

  window.__onWhisper = function (line) {
    if (!line) { say(localLine()); return; }
    say(line);
    speak(line);
  };

  window.__onReply = function (reply) {
    if (!reply) return;
    say(reply, Math.max(3400, 1200 + reply.length * 260));
    speak(reply);
  };

  // 主进程把 AI 的话推过来
  try { if (N && N.onReply) N.onReply(window.__onReply); } catch (e) {}

  // 动作面板点选 → 直接播这个动作
  try {
    if (N && N.onPlay) {
      N.onPlay(function (id) {
        if (!id) return;
        lastTouchAt = Date.now();
        play(id);
      });
    }
    if (N && N.onIdle) {
      N.onIdle(function () {
        var i = pick(POOL.idle);
        if (i) play(i);
        say('');
      });
    }
  } catch (e) {}

  setInterval(function () {
    var now = Date.now();
    if (now >= nextActAt) doAct();
    if (now >= nextTalkAt) doWhisper();
  }, 800);

  // 设置面板保存后主进程会通知，重读一遍（频率/透明度/半隐开关等）
  function refreshAll() {
    readSettings();
    layoutFixed();
    if (!SET.edgeHide) { edgeOffTarget = 0; }
    lastTouchAt = Date.now();
  }
  try { if (N && N.onSettingsChanged) N.onSettingsChanged(refreshAll); } catch (e) {}

  layoutFixed();

  // ---------- 启动 ----------
  // 贴边半隐的缓动 + 触发判断
  function updateEdgeHide(dt) {
    if (!SET.edgeHide) {
      edgeOffTarget = 0;
    } else if (dragging) {
      edgeOffTarget = 0;
      lastTouchAt = Date.now();
    } else if (Date.now() - lastTouchAt > 9000) {
      // 靠左就藏左边，靠右就藏右边（以当前所在显示器为准）
      var dd = hereDisp();
      if (px < dd.x + 40) edgeOffTarget = -WIN_W * 0.62;
      else if (px > dd.x + dd.w - WIN_W - 40) edgeOffTarget = WIN_W * 0.62;
      else edgeOffTarget = 0;
    }

    if (edgeOff !== edgeOffTarget) {
      var d = edgeOffTarget - edgeOff;
      var step = Math.sign(d) * Math.min(Math.abs(d), Math.max(0.6, Math.abs(d) * 0.22));
      edgeOff += step;
      if (Math.abs(edgeOffTarget - edgeOff) < 0.5) edgeOff = edgeOffTarget;
      applyPos();
    }
  }

  var lastLoopTs = 0;
  function loop(ts) {
    var now = ts || 0;
    var dt = lastLoopTs ? Math.min(0.05, (now - lastLoopTs) / 1000) : 0.016;
    lastLoopTs = now;
    drawFrame();
    physics(now);
    updateEdgeHide(dt);
    requestAnimationFrame(loop);
  }

  function boot() {
    glReady = initGL();
    var i = pick(POOL.idle);
    play(i || 'a001');
    scheduleAct();
    scheduleTalk();
    requestAnimationFrame(loop);
    setTimeout(function () { say('我来啦～', 2400); }, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else boot();

  window.__pet = {
    say: say, play: play, pool: POOL,
    // 调试用：强制触发一次随机动作 / 走一段，方便验证
    doAct: function () { doAct(); },
    walk: function (dir, dist) {
      var from = px, target = clampX(px + (dir || 1) * (dist || 120));
      var start = Date.now(), dur = 1800;
      (function step() {
        var k = Math.min(1, (Date.now() - start) / dur);
        px = from + (target - from) * k;
        applyPos();
        if (k < 1) requestAnimationFrame(step);
      })();
      return [from, target];
    },
    setGravity: function (g) { PHY.g = g; },
    settings: function () { return SET; },
    // 调试：直接把窗口挪到某点（会走 clamp），返回实际落点与所在显示器
    goto: function (x, y) {
      px = clampX(x); py = clampY(y); applyPos();
      var d = hereDisp();
      return { x: Math.round(px), y: Math.round(py), disp: d.x + ',' + d.y + ' ' + d.w + 'x' + d.h };
    },
    edgeOff: function () { return { now: edgeOff, target: edgeOffTarget }; },
    info: function () {
      return {
        x: px, y: py, winW: WIN_W, winH: WIN_H,
        scrW: SCR_W, scrH: SCR_H,
        nativeAlpha: NATIVE_ALPHA, ready: ready, gl: glReady
      };
    }
  };
})();
