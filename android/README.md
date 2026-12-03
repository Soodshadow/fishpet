# Android 端（Java 原生壳）

和 PC 端共用同一份前端：`../shared/`（`pet.js` + 114 段 webm）。

## 目录

```
android/
├── app/src/main/
│   ├── java/cn/dspet/fish/      Java 源码
│   │   ├── PetService.java      悬浮窗 + WebView + 桥接（核心）
│   │   ├── PanelActivity.java   动作/设置面板（悬浮卡片）
│   │   ├── ChatApi.java         DeepSeek 对话
│   │   ├── Tts.java             系统语音
│   │   ├── Prefs.java           配置存储
│   │   └── ...
│   ├── res/                     布局、drawable、主题
│   └── AndroidManifest.xml
├── app/build.gradle.kts
└── sync-shared.cmd              把 ../shared 同步进 assets
```

> **assets 不在仓库里**：`app/src/main/assets/` 由 `sync-shared.cmd` 从 `../shared/`
> 同步生成，内容与仓库根目录的 `shared/` 完全一致，不重复存储。

## 构建

需要一个能跑的 Android 构建环境（JDK 17+、Android SDK、Gradle）。

```bat
:: 1. 先把共用前端同步进 assets
sync-shared.cmd

:: 2. 构建（仓库自带 gradle wrapper，不需要另装 Gradle）
gradlew.bat assembleDebug
```

需要 JDK 17+ 和 Android SDK（`ANDROID_HOME` 指向它）。
`sync-shared.cmd` 里默认写的是 `D:\fishpet\shared`，换机器要改这个路径。

产物：`app/build/outputs/apk/debug/app-debug.apk`

`sync-shared.cmd` 里默认写的是 `D:\fishpet\shared`，换机器需要改这个路径。

## 两端怎么共用一份前端

`pet.js` 用**桥接对象是否存在**来区分平台：

```js
var N = window.AndroidPet    // Android：Java 的 addJavascriptInterface 注入
     || window.PetHost       // PC：Electron preload 暴露
```

Android 侧只实现部分方法，其余由 `try/catch` 兜住。关键判断：

| 方法 | PC | Android |
|---|---|---|
| `resize(w,h)` | ✅ 有（窗口尺寸由页面算） | ❌ **刻意不提供** |
| `getDisplays()` | 返回所有显示器 | 返回单屏 JSON 字符串 |
| `getDensity()` | 1（DIP） | 设备密度（如 2.625） |
| `hasNativeDrag()` | false（JS 拖动） | true（Java 原生拖动） |

> `resize` 的**存在与否**就是平台判断依据。给 Android 加一个空 `resize`
> 会让页面按 PC 逻辑自己算窗口尺寸，结果和实际窗口对不上，内容被裁。

## 交互

| 操作 | 结果 |
|---|---|
| 单击 | 播一个动作 + 说一句 |
| 双击 | 打开对话面板 |
| 长按 600ms | 轮盘：动作 / 聊天 / 设置 |
| 拖动 | 拖到哪放哪 |

## 素材授权

动画素材来自 **dsh-pet**（CC BY-NC-SA 4.0，不可商用），详见仓库根目录 `NOTICE.md`。
