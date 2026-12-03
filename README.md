# 小鱼桌宠

一只住在桌面上的 Q 版蓝发小女仆。**Windows** 与 **Android** 两端共用同一份前端。

## 下载即用

去 [Releases](https://github.com/Soodshadow/fishpet/releases) 下载：

| 平台 | 文件 | 用法 |
|---|---|---|
| Windows | `fishpet-win-x64-v0.1.0.zip`（193MB） | 解压，双击 `小鱼桌宠.exe`，免安装 |
| Android | `fishpet-android-v0.1.0.apk`（58MB） | 直接安装 |

**不需要注册、不需要填 API Key**：动画、交互、动作面板、长按菜单、语音全部可用。
只有 AI 对话要你自己的 DeepSeek Key（设置 → 对话），不填就用内置台词。

## 素材与署名

- 动画素材来自开源项目 **dsh-pet**：https://github.com/PC2005-cloud/dsh-pet
- 授权：**CC BY-NC-SA 4.0**（署名 · 非商业性使用 · 相同方式共享）
- 形象「大肥鱼 / 小鱼」为社区二次创作，**不可商用**

软件内「设置 → 关于」也有这些信息。

## 目录

```
D:\fishpet\
├── shared\                     两端共用，唯一一份
│   ├── pet\
│   │   ├── index.html          页面骨架 + 浏览器调试 mock
│   │   └── pet.js              渲染 / 物理 / 动画 / 气泡（核心）
│   ├── webm\                   114 段 VP9-alpha 动画（55 MiB）
│   └── anim-config.json        动作池配置
├── desktop\                    Windows 外壳（Electron）
│   ├── main.js                 窗口 / 置顶 / 位置 / 托盘 / 自定义协议
│   ├── preload.js              宠物页桥接（window.PetHost）
│   ├── settings.js             设置存储 + 开机自启
│   ├── settings.html           设置面板
│   ├── settings-preload.js     设置页桥接
│   ├── package.json
│   └── icon.png                托盘图标
├── docs\                       预览截图
├── run.cmd                     一键启动
└── README.md
```

Android 端 Java 源码在 `D:\petclone\app\src\main\java\cn\dspet\fish\`（P6 才同步）。

## 运行

```bat
D:\fishpet\run.cmd
```

首次需要 Electron 运行时（约 150MB）：

```bat
cd /d D:\fishpet\desktop
npm install
```

> **网络提示**：GitHub 拉 Electron 二进制在本机会超时，改用镜像：
> ```bat
> curl -L -o electron.zip https://npmmirror.com/mirrors/electron/45.6.0/electron-v45.6.0-win32-x64.zip
> powershell -Command "Expand-Archive electron.zip -DestinationPath node_modules/electron/dist -Force"
> ```
> 删掉 `electron.zip`，并确保 `node_modules\electron\path.txt` 内容正好是 `electron.exe`（**不能有换行**）。

## 架构：一份前端，两个壳

```
shared/pet/pet.js
   │
   │  var N = window.AndroidPet   // Android：Java 注入
   │        || window.PetHost     // PC：preload 暴露
   ▼
 同一套：视频 → WebGL 抠图/alpha → canvas，物理、气泡、动画全在这里
```

两个壳实现同名方法：

```
getScreenWidth/Height, getWidth/Height, getX/Y, getDensity
moveTo(x,y), rememberPos(x,y)
speak(text), getSettings(), getAnimConfig(), onSettingsChanged(cb)
openPanel(tab), openApp(), hidePet(), toast(msg)
chat(text), whisper(), hasKey(), clearChat()
hasNativeDrag()   ← Android true（原生拖动），PC false（JS 拖动）
getDensity()      ← Android 2.625（设备像素），PC 1（DIP）
```

## 五个必须知道的坑（都已踩过并处理）

### 1. 不能用 `file://` 加载页面

Chromium 把 `file://` 当不透明源，视频被判跨域，`gl.texImage2D(video)` 抛
`SecurityError`，表现是**窗口全透明、什么都不显示**。

→ 用自定义协议 `app://fishpet/...`，`protocol.handle` 从 `shared/` 提供文件。
Android 端同理，用 `WebViewAssetLoader`。

### 2. `ELECTRON_RUN_AS_NODE=1` 会让 Electron 变纯 Node

被设置后 `electron.exe` 以 Node 模式运行，`require('electron')` 返回路径字符串，
所有 API 都是 `undefined`。→ `run.cmd` 里显式清掉这个变量。

### 3. 非整数缩放下窗口每帧涨 1px

只调 `win.setPosition(x, y)` 时 Windows 会重算尺寸。实测几十帧后窗口从
220×317 涨到 716×830。→ 改用 `setBounds({x,y,width,height})` 显式带尺寸，
并把位置对齐到物理像素网格。

### 4. 窗口失焦后动画停

Chromium 会节流后台页面的 `requestAnimationFrame`。
→ `webPreferences.backgroundThrottling: false`。

### 5. 裁剪比例在两个文件里各写一份

`shared/pet/pet.js` 的 `CHAR_ASPECT` 和 `desktop/main.js` 的 `CHAR_ASPECT`
必须一致。曾经 pet.js 里写死旧值，导致角色**纵向拉伸 12.4%**、
两行气泡被窗口顶裁掉。
→ pet.js 现在从 `CX0/CX1/CY0/CY1` 推导，main.js 是常量 1.0458，改裁剪框时两边都要改。

### 6. alpha 侵蚀削太狠会把细线擦断

为压掉 VP9 alpha 边缘的彩色杂点，对着色器里的 alpha 做了 `smoothstep` 侵蚀。
第一版阈值 `0.12~0.42` 太狠，**呆毛那根细茎 alpha 本来就低，被整个擦掉**，
表现为头顶一小撮卷毛悬空、和头断开。
→ 阈值降到 `0.04~0.18`，细茎保住，杂点也还在可接受范围。

## 当前状态

| 能力 | 状态 |
|---|---|
| 透明窗口 / 置顶 / 托盘 | ✅ |
| 114 段动画 + 气泡 | ✅ |
| 无重力，丢哪待哪 | ✅ |
| 会自己走动（贴边掉头） | ✅ |
| 设置面板（托盘「设置…」） | ✅ |
| 开机自启（默认关闭） | ✅ 已验证写入/删除注册表 |
| 位置记忆 | ✅ |
| 贴边半隐 | ✅ 可开关，默认关 |
| 鼠标靠近反应 | ✅ 可开关，默认开 |
| 非待机动作播一遍回待机 | ✅ |
| 轮廓彩色杂点 | ✅ 用 alpha 侵蚀修掉 |
| **DeepSeek 对话** | ✅ 聊天窗口 + 主动搭话（需填 API Key） |
| **系统 TTS** | ✅ 用 Windows SAPI，自动挑中文音色 |
| **截屏 / 框选提问** | ✅ 托盘「截图提问…」，能看懂图 |
| **前台窗口感知** | ✅ 语气里会提到你在用什么软件 |
| **打包成便携版** | ✅ 双击 exe 直接用，免安装 |
| **固定窗口** | ✅ 不再忽大忽小 |
| **语音音量调节** | ✅ 0~100% |
| **动作面板** | ✅ 托盘 / 长按轮盘进入，按分类列出全部动作 |
| **长按轮盘** | ✅ 动作 / 聊天 / 设置 |

### 开机自启

`settings.js` 用 Electron 内置的 `app.setLoginItemSettings`，写
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`。开发态写入的命令：

```
"<electron.exe>" "<app 目录>" --hidden
```

`--hidden` 保证开机只出宠物、不弹设置窗口。**默认 `autoStart: false`**，不写任何注册表项。

实测：设置里开 → 注册表出现 `electron.app.Electron`；关 → 该项消失。

### 动作池数据（实测）

逐个加载并**等 `seeked` 再取帧**，量了全部 114 个动作（每个 6 帧）：

```
并集：x 0.253 ~ 0.700    y 0.172 ~ 0.917
取框：x 0.225 ~ 0.725    y 0.095 ~ 0.945   （四周留大余量，防止贴屏边被切）
宽高比 = (0.725-0.225)*640 / ((0.945-0.095)*360) ≈ 1.0458
默认窗口宽 240（角色显示约 159px 宽）
```

验证：把 `a088 / a004 / a081 / a106` 的关键帧画出来叠加裁剪框目视核对，
角色都在框内且有余量。

> 有一份独立审核称并集是 `x 0.1484~0.9297 / y 0.0333~0.9611`，
> 点名 `a088` 水流到 0.93、`a004` 月亮在 0.73~0.91。
> 我用等待 `seeked` 的方式重测这批文件，**复现不出来**（并集仍是
> `0.2531~0.6984 / 0.175~0.9167`），也把帧画出来目视确认过没有超出框的内容。
> 差异可能来自取样时机或 alpha 判定阈值不同，记录在案。

### P2：对话与语音

```
双击她 / 托盘 → 设置 → 对话 里填 API Key
聊天窗口：双击她有 Key 时打开；托盘里也能开
```

- 模型默认 `deepseek-chat`，可在设置里改
- 人设可改，留空用内置（和 Android 端同一套措辞）
- **只输出一句话**：system prompt 明确要求不加引号、不解释
- 保留最近 12 条上下文
- 她每 1.5~4 分钟会自己搭话一次（需已填 Key）
- 说话时走 TTS，系统里有 `Microsoft Huihui (zh-CN)` 就用中文音色，
  没有就退回默认（可能读成英文腔）

API Key 只存在本机 `desktop/settings.json`，不上传任何地方。

### P3：截图提问

```
托盘 → 截图提问… → 拖一个框 → 聊天窗口带图打开 → 问就完事
```

流程：

1. 取鼠标所在显示器的全屏（`desktopCapturer`，按物理分辨率）
2. 弹全屏遮罩，拖框选（Esc / 右键取消，太小当误触）
3. 按 DPI 裁剪，超过 1024px 的自动缩到 1024
4. 图片以 dataURL 塞进聊天窗口预览
5. 发送时按 OpenAI 多模态格式（`image_url`）发出去

实测：截一张文件夹的图问她「这是什么」，回「是主人的模型文件夹啦」——
说明模型确实看到了图。

> **注**：公共 API 的 `deepseek-chat` 文档上没写支持图片，但实测能用。
> 如果哪天不行了，在设置里填「看图用的模型」（`visionModel`），
> 图片请求会优先用它，没填就退回 `model`。

### 遮罩透明度：窗口和页面都要透明

框选遮罩踩过一次连环坑，两层都要改：

1. `BrowserWindow` 必须 `transparent: true` + `backgroundColor: '#00000000'`
2. **`region.html` 的 `html,body` 也不能有背景色**

只改第 1 条不够：窗口透明了，但页面自己画了 `background:#000`，
照样整屏纯黑，用户只能盲选。暗化只由 `#bg`（35% 黑）负责。

实测（截图后算平均亮度）：遮罩区域能看到桌面壁纸和窗口，整体压暗。

### 窗口尺寸：为什么最后改回固定

一度做过「每个动作按自己的包围盒改窗口大小」，理论上窗口面积能省 40%。
**真机上不行**：动作一换窗口就忽大忽小，移动时还会抖，观感很跳；
而且透明区域本来就点不到，省那点面积不划算。

现在统一用覆盖全部动作的裁剪框（`0.225~0.725 / 0.095~0.945`），窗口尺寸固定：

```
设置里的「角色大小」= 角色显示宽度
窗口宽 = 角色宽 / 0.335 × 0.5
窗口高 = 窗口宽 / 1.0458 + 72（气泡留白）
角色 160px → 窗口 240×302
```

`shared/anim-bbox.json` 仍然保留（114 个动作的真实边界），
用来验证「统一框确实覆盖了所有动作」：
实测最大范围是 `a012` 的 `x 0.2531~0.700`、`a105` 的 `y 0.1278~0.85`，都在框内。

### 跨屏：拖动时不做单屏钳制

原来 `clampX/clampY` 用「窗口中心点」判断在哪块屏。从副屏往主屏拖时，
窗口中心始终还留在副屏范围内，于是被钳在副屏边界——**永远拖不回去**。

现在分两种时机：

| 时机 | 钳制范围 |
|---|---|
| 拖动中 | 所有显示器 workArea 的**并集**（防拖丢，但不拦跨屏） |
| 松手后 | 按中心点吸附到最近的显示器 |
| 自己走 / 甩出去 | 按所在显示器钳制 |

实测：从副屏 `y=1400` 拖到主屏 `y=0` 成功，松手吸附到 `y=96`。

### 窗口尺寸：绝不能回读 getBounds

150% 缩放下 `getBounds()` 返回的宽高带小数，拿它写回 `setBounds` 会累积：

```
240 → 241 → 242 → … → 13421（实测）
```

现在宽度只由 `pet:resize` 决定并缓存到 `winW/winH`，
`pet:move` 直接用缓存值，**从不回读**。
实测稳定在 `240×301 DIP`（`360×452` 物理），5 秒内零增长。

### 自己走动：纯平移，不抖不闪回

踩过两个坑：

1. **physics 和走动同时改坐标** → 一边往前走一边被惯性拉回，表现为「动一下闪回去」。
   现在走动期间设 `walking` 标志，physics 直接 return。
2. **走路时加上下起伏** → 窗口上下抖，很怪。去掉，改成纯水平平移。

拖拽时必须立刻停下：`onDown` 里 `cancelWalk()` 递增一个序列号，
旧的 `requestAnimationFrame` 循环发现号变了就退出，绝不继续改坐标。

实测轨迹（250ms 采样）：

```
217 → 213 → 207 → 196 → 186 → 176 → 168 → 164 → 162
                              （停 1.5 秒）
162 → 164 → 176 → 196 → 229 → 258 → 280 → 286 （停）→ 292 → 302 → 320
```

拖动时按下 1.5 秒内坐标完全不动（`362 → 362`）。

### Android 动作面板（P6）

Android 的 `assets/panel/index.html` 重写成了「动作 + 设置」两个标签页：

- **动作**：按分类列出 105 个动作，点一下直接播（走 `PanelHost.playAction`）
- **设置**：大小 / 透明度 / 动作频率 / 说话频率 / 贴边半隐 / 开机自启 / 语速 / API Key / 模型 / 人设

跨 Activity 播放靠 `PetService.playById()`（静态弱引用 + `evaluateJavascript` 调 `window.__pet.play`）。

⚠️ **同步脚本的坑**：早先 `sync-shared.cmd` 用了 `robocopy /MIR` 镜像整个 `assets` 目录，
结果把 Android 特有的 `assets/panel/` 一起删掉了（**不可恢复**，只能重写）。
现在改成只复制 `pet/`、`webm/` 和三个 json，**不加 `/MIR` / `/PURGE`**，目标里多出来的东西一律不动。

### Android 同步（P6）：唯一真相在 shared

**踩过的坑**：P0 时把 petclone 的资产「复制」了一份到 `D:\fishpet\shared`，
之后所有改动都只在 fishpet 里做，Android 那份副本一直没动。
最后一次比对发现两边差了一整轮改动：

```
Android assets   pet.js  md5 b53e401e…  12-02 20:11（旧）
fishpet/shared   pet.js  md5 3d4e016d…               （新）
```

现在 Android 构建前强制同步：

```bat
petclone\sync-shared.cmd     把 D:\fishpet\shared 镜像到 app\src\main\assets
petclone\build.bat          自动先调 sync-shared，再跑 gradle
```

用 `robocopy /MIR` 全量镜像，多出来的旧文件也会被删。
同步后 md5 一致，APK 里解出的 `pet.js` 也确认是新版。

### Android 同步（P6）

`pet.js` 两端共用，但 PC 端新增的能力 Android 没有，靠 `try/catch` 兜着不会崩，
只有一处需要特别处理：

**`layoutFixed()` 用「有没有 `N.resize`」区分平台**：

| | `resize` 存在 | 行为 |
|---|---|---|
| PC | ✅ | 按「角色大小」算窗口尺寸，通知主进程改窗口 |
| Android | ❌ | 窗口由 Java 控制，页面铺满实际视口 |

> 给 Android 加一个空 `resize` 会破坏这个判断 —— 页面会按 PC 逻辑自己算尺寸，
> 结果和实际窗口对不上，内容被裁。所以 Android 端**刻意不提供** `resize`。

已补到 Android 桥接的：`getDisplays()`（返回单屏 JSON 字符串，页面会解析）。

### P4：前台窗口感知

对话前读一次前台窗口的「进程名 + 标题」，塞进 system prompt：

```
【主人正在用的窗口】DSH NEXT：查看 ComfyUI K2 编辑项目并评估配置
```

实测问她「你觉得我现在在忙什么」，回「在折腾 ComfyUI 的 K2 配置吧～」。

- 只读标题，**不读窗口内容、不截屏、不做 OCR**
- 会自动跳过桌宠自己的三个窗口（标题都带「小鱼」）
- 设置里可关
- 实现用 PowerShell 取 `GetForegroundWindow`。
  C# 类型首次编译要 3~6 秒，所以**编译成 DLL 缓存到临时目录**，之后约 300~700ms。
  再叠 8 秒结果缓存，连续对话不会重复拉进程。

### 主动搭话的返回值约定

`pet:whisper` 有三种结果，页面据此决定要不要补本地台词：

| 返回 | 含义 | 页面行为 |
|---|---|---|
| `true` | 已生成并推送 `pet:reply` | 什么都不做（气泡由 `__onReply` 负责） |
| `null` | 没 key / 网络失败 | 用本地台词兜底 |
| 抛异常 | 同上 | 用本地台词兜底 |

早期版本返回值语义不清，导致「AI 说了话但被本地台词盖掉」，
以及「只扣 token 一声不吭」两个问题。

## 已知问题

- 角色轮廓在**高倍放大**下仍有极少量白点（alpha 侵蚀后的残留），正常尺寸看不出来。
  根因是 VP9 alpha 边缘的色度残留，彻底解决要单独解 alpha 平面。
- 鼠标拖拽走 JS 的 `screenX/screenY` + 指针捕获，已加失焦兜底，真机手感待验
- 窗口边界钳制只用宽高、忽略工作区原点，任务栏在顶部/副屏负坐标时会算错
- 多显示器切换后 `getScreen*()` 是启动时的快照，未做实时刷新
- 设置窗口用 `file://` 加载（无视频，不影响），未走 `app://`

### 交互入口

| 操作 | 结果 |
|---|---|
| 单击 | 播一个点击动作 + 说一句 |
| 双击 | 打开聊天窗口 |
| 长按 600ms | 弹出轮盘：动作 / 聊天 / 设置 |
| 拖动 | 拖到哪放哪 |
| 托盘右键 | 想让她做什么… / 截图提问… / 设置… / 开机自启 / 退出 |

### 动作面板

参考原 APK 的「想让她做什么？」，按素材自带的五个分类列出全部 80 个动作：

```
打招呼(5) / 小动作(21) / 玩耍(27) / 吃什么(12)
时节(21) / 睡觉(3) / 移动(5) / 余额(6) / 吃饭(3) / 文字(2)
```

共 105 个动作。剩下 9 个（待机、拖拽反馈、工作状态）是自动触发的，不进面板。

名字来自 `shared/anim-map.json`（114 条 ID→中文名），
点一下立刻播放，窗口会根据该动作的包围盒自动改大小。

## 打包

```bat
cd /d D:\fishpet
node build-portable.js
node build-portable.js --with-settings    :: 把自己的配置（含 API Key）一起带进去
```

产物：`release\小鱼桌宠\小鱼桌宠.exe`，约 412MB，双击即用。

**没走 electron-builder**，原因是它要额外下载 winCodeSign / nsis，
这台机器到 GitHub 的下载经常超时。直接复用已经装好的 electron 运行时，
把应用目录塞进 `resources/app`，零网络依赖。

#### 交互入口

| 操作 | 结果 |
|---|---|
| 单击 | 播一个点击动作 + 说一句 |
| 双击 | 打开聊天窗口 |
| 长按 600ms | 弹出轮盘：动作 / 聊天 / 设置 |
| 拖动 | 拖到哪放哪 |
| 托盘右键 | 想让她做什么… / 截图提问… / 设置… / 开机自启 / 退出 |

### 动作面板

参考原 APK 的「想让她做什么？」，按素材自带的五个分类列出全部 80 个动作：

```
打招呼(5) / 小动作(21) / 玩耍(27) / 吃什么(12)
时节(21) / 睡觉(3) / 移动(5) / 余额(6) / 吃饭(3) / 文字(2)
```

共 105 个动作。剩下 9 个（待机、拖拽反馈、工作状态）是自动触发的，不进面板。

名字来自 `shared/anim-map.json`（114 条 ID→中文名），
点一下立刻播放，窗口会根据该动作的包围盒自动改大小。

## 打包后必须处理的几件事（都做了）

| 问题 | 处理 |
|---|---|
| `__dirname` 在只读目录 | 配置改写到 `app.getPath('userData')`，即 `%APPDATA%\小鱼桌宠\settings.json` |
| 开机自启参数 | 打包后 exe 本身就是应用，只传 `--hidden`；开发态才需要额外传 app 路径 |
| 首次运行没有配置 | `--with-settings` 会把配置存成 `settings.default.json`，首次运行自动铺一层 |
| Electron 默认应用 | 删掉 `resources/default_app.asar`，避免误加载 |

> `--with-settings` 会**把你的 API Key 打进包里**，只适合自己用，别分发。

开发态仍然用 `run.cmd` 启动（它清 `ELECTRON_RUN_AS_NODE` 并调 `desktop/node_modules` 里的 electron）。
打包版直接双击 exe，不需要 `run.cmd`。

## 调试入口

页面里 `window.__pet`：

```js
__pet.info()             // 位置/窗口/屏幕尺寸/alpha 模式
__pet.play('a012')       // 强制播某个动作
__pet.doAct()            // 强制抽一次随机动作
__pet.walk(1, 150)       // 强制往右走 150px
__pet.say('测试')        // 弹气泡
__pet.settings()         // 当前生效的设置
__pet.edgeOff()          // 贴边半隐的偏移状态
```

Electron 侧：`electron.exe . --remote-debugging-port=9333`，然后
`http://127.0.0.1:9333/json` 拿 CDP 目标，可直接改 DOM / 截图。

## 素材授权

动画来自开源项目 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（MIT / CC BY-NC-SA 4.0）。
形象「大肥鱼」为社区二创，**不可商用**。
