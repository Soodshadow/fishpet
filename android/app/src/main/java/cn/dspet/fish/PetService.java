package cn.dspet.fish;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

/**
 * 桌宠本体。
 *
 * 结构：
 *   WindowManager 透明悬浮窗（大小 = 桌宠框 + 头顶气泡区）
 *    └─ WebView（透明、硬件加速）加载 assets/pet/index.html
 *         └─ pet.js 负责：视频播放 / WebGL 抠图 / 物理 / 气泡 / 交互
 *
 * 位置与物理都在 JS 里算，Java 只负责把窗口挪过去（moveTo）。
 */
public class PetService extends Service {

    public static final String ACTION_START = "cn.dspet.fish.START";
    public static final String ACTION_STOP = "cn.dspet.fish.STOP";

    private static final String CH_ID = "fish_pet_run";
    private static final int NOTI_ID = 1001;

    private WindowManager wm;
    private WebView web;
    private WindowManager.LayoutParams lp;

    private int screenW, screenH;
    private int winW, winH;
    private int posX, posY;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private Tts tts;
    private ChatApi chat;

    public static boolean running = false;

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        INSTANCE = new java.lang.ref.WeakReference<>(this);
        tts = new Tts(this);
        chat = new ChatApi(this);
        startForegroundCompat();
        ui.post(this::buildOverlay);
    }

    // ---------------- 前台通知 ----------------

    private void startForegroundCompat() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CH_ID, getString(R.string.channel_pet), NotificationManager.IMPORTANCE_LOW);
            ch.setDescription(getString(R.string.channel_pet_desc));
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CH_ID)
                : new Notification.Builder(this);
        b.setContentTitle(getString(R.string.app_name))
                .setContentText("在你的桌面上活动")
                .setSmallIcon(R.drawable.ic_launcher_fg)
                .setOngoing(true)
                .setContentIntent(pi);

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTI_ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTI_ID, b.build());
        }
    }

    // ---------------- 悬浮窗 ----------------

    private void buildOverlay() {
        if (web != null) return;

        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        DisplayMetrics dm = getResources().getDisplayMetrics();
        screenW = dm.widthPixels;
        screenH = dm.heightPixels;
        // 注意：不要用 getCurrentWindowMetrics() 取屏幕尺寸。
        // 它在部分设备/ROM 上返回的是「含导航栏的最大窗口边界」（实测 2400 → 2528），
        // 会直接把悬浮窗推到屏幕外。DisplayMetrics 才是真实物理屏尺寸。

        float density = dm.density;
        int petW = (int) (Prefs.petWidthDp(this) * density);
        if (petW < 90) petW = 90;
        if (petW > screenW) petW = screenW;
        winW = petW;
        // 视频 640x360，裁剪区 x 0.265~0.680（宽 0.415*640=265.6）、y 0.110~0.930（高 0.82*360=295.2）
        // 裁剪区宽高比 = 265.6/295.2 ≈ 0.8997
        int charH = (int) (petW / 0.8997f);
        int bubbleH = (int) (72 * density);
        winH = charH + bubbleH;
        if (winH > screenH) winH = screenH;

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;

        lp = new WindowManager.LayoutParams(
                winW, winH, type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        int defX = (screenW - winW) / 2;
        int defY = (int) (screenH * 0.55f);
        int lx = Prefs.lastX(this), ly = Prefs.lastY(this);
        // 越界就丢弃（换分辨率 / 换机型后旧坐标可能落在屏幕外）
        if (lx < 0 || lx > screenW - winW) lx = defX;
        if (ly < 0 || ly > screenH - winH) ly = defY;
        lp.x = lx;
        lp.y = ly;
        posX = lp.x;
        posY = lp.y;

        web = new WebView(this);
        web.setBackgroundColor(0x00000000);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (Build.VERSION.SDK_INT >= 19) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        // ★ 关键：不能用 file:// 直接加载。
        //   WebView 把每个 file:// 资源当成独立源，视频会被判成「跨域」，
        //   gl.texImage2D(video) 直接抛 SecurityError，画面全透明。
        //   走 WebViewAssetLoader → https://appassets.androidplatform.net/assets/...
        //   同源、有正确 MIME、也不用管 ../ 归一化。
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidPet");
        attachNativeDrag();
        web.loadUrl("https://appassets.androidplatform.net/assets/pet/index.html");

        wm.addView(web, lp);
    }

    /** 供 JS 调用的原生桥 */
    private final class Bridge {

        @JavascriptInterface
        public int getScreenWidth() { return screenW; }

        @JavascriptInterface
        public int getScreenHeight() { return screenH; }

        @JavascriptInterface
        public int getWidth() { return winW; }

        @JavascriptInterface
        public int getHeight() { return winH; }

        @JavascriptInterface
        public int getX() { return posX; }

        @JavascriptInterface
        public int getY() { return posY; }

        @JavascriptInterface
        public float getDensity() { return getResources().getDisplayMetrics().density; }

        @JavascriptInterface
        public void moveTo(int x, int y) {
            if (x == posX && y == posY) return;
            posX = x;
            posY = y;
            ui.post(() -> {
                if (web == null || lp == null) return;
                lp.x = x;
                lp.y = y;
                try { wm.updateViewLayout(web, lp); } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void rememberPos(int x, int y) {
            Prefs.setLastPos(PetService.this, x, y);
        }

        @JavascriptInterface
        public void speak(String text) {
            tts.speak(text);
        }

        @JavascriptInterface
        public String getSettings() {
            // actMul|talkMul|alpha|edgeHide|ttsOn|ttsRate
            return Prefs.actMul(PetService.this) + "|"
                 + Prefs.talkMul(PetService.this) + "|"
                 + Prefs.alpha(PetService.this) + "|"
                 + (Prefs.edgeHide(PetService.this) ? 1 : 0) + "|"
                 + ("off".equals(Prefs.ttsMode(PetService.this)) ? 0 : 1) + "|"
                 + Prefs.ttsRate(PetService.this);
        }

        @JavascriptInterface
        public String getAnimConfig() {
            return Assets.read(PetService.this, "anim-config.json");
        }

        @JavascriptInterface
        public void openPanel(String tab) {
            openPanelSafe(tab);
        }

        @JavascriptInterface
        public void openApp() {
            ui.post(() -> {
                Intent i = new Intent(PetService.this, MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            });
        }

        @JavascriptInterface
        public void hidePet() {
            ui.post(PetService.this::stopSelf);
        }

        @JavascriptInterface
        public void toast(String msg) {
            ui.post(() -> android.widget.Toast
                    .makeText(PetService.this, msg, android.widget.Toast.LENGTH_SHORT).show());
        }

        /** 对话：异步，结果通过 evaluateJavascript 回传 */
        @JavascriptInterface
        public void chat(String text) {
            PetService.this.chat.send(text, reply -> ui.post(() ->
                    eval("window.__onReply && window.__onReply("
                         + org.json.JSONObject.quote(reply) + ")")));
        }

        @JavascriptInterface
        public void clearChat() {
            PetService.this.chat.clearHistory();
        }

        /** 让 JS 主动请求一次碎碎念（走模型） */
        @JavascriptInterface
        public void whisper() {
            PetService.this.chat.whisper(line -> {
                if (line == null) return;
                ui.post(() -> eval("window.__onWhisper && window.__onWhisper("
                        + org.json.JSONObject.quote(line) + ")"));
            });
        }

        /** 告诉 JS：拖动/点击/长按由原生接管，别再自己绑 pointer 事件 */
        @JavascriptInterface
        public boolean hasNativeDrag() { return true; }

        @JavascriptInterface
        public boolean hasKey() {
            return !Prefs.dsKey(PetService.this).isEmpty();
        }

        // ---- 以下是 PC 端接口的 Android 版，保证 pet.js 两端同一份 ----

        /** 安卓只有一个可用区（整屏减状态栏）。返回 JSON 字符串给页面。 */
        @JavascriptInterface
        public String getDisplays() {
            String wa = "{\"x\":0,\"y\":0,\"w\":" + screenW + ",\"h\":" + screenH + "}";
            String one = "{\"id\":\"0\",\"wa\":" + wa + ",\"bounds\":" + wa
                    + ",\"primary\":true}";
            return "{\"displays\":[" + one + "],\"cursor\":{\"x\":0,\"y\":0}}";
        }

        // 注意：这里**刻意不提供 resize()**。
        // pet.js 用「有没有 resize」来区分平台：
        //   有 → PC（尺寸由页面算、主进程改窗口）
        //   没有 → Android（窗口由 Java 控制，页面铺满视口）
        // 若给 Android 加一个空 resize，页面会按 PC 逻辑自己算尺寸，
        // 结果和实际窗口对不上，内容会被裁。
        //
        // 对话/动作面板由 Java 直接 evaluateJavascript 调
        // window.__onReply / window.__pet.play()，也不需要页面注册回调。
    }

    // ==================================================================
    //  原生拖动
    //
    //  为什么必须放在 Java 侧：
    //  窗口自己一移动，同一根手指在 WebView 里的 clientX 就会反向变化
    //  （窗口右移 10px → clientX 少 10px），JS 算出来的位移立刻归零，
    //  表现为「在原点和新位置之间来回拉扯」。
    //  只有 MotionEvent.getRawX/getRawY 是屏幕绝对坐标，不随窗口移动。
    // ==================================================================

    private static final int DRAG_SLOP_PX = 12;      // 判定「拖动」而不是「点击」的阈值
    private static final long LONG_PRESS_MS = 600;   // 长按开面板

    /** 当前存活的实例，供动作面板跨 Activity 调用 */
    private static java.lang.ref.WeakReference<PetService> INSTANCE = null;

    /** 让宠物播指定动作（动作面板点选用） */
    public static void playById(String id) {
        PetService svc = INSTANCE == null ? null : INSTANCE.get();
        if (svc != null) svc.playOnUi(id);
    }

    private void playOnUi(String id) {
        if (web == null || id == null || id.isEmpty()) return;
        final String js = "window.__pet && window.__pet.play(" + quoteJs(id) + ")";
        ui.post(() -> {
            try { web.evaluateJavascript(js, null); } catch (Exception ignored) {}
        });
    }

    private static String quoteJs(String s) {
        String e = s.replace("\\", "\\\\").replace("'", "\\'");
        return "'" + e + "'";
    }

    private boolean nativeDragging = false;
    private boolean dragMoved = false;
    private boolean longFired = false;
    private float downRawX, downRawY;
    private int dragStartLpX, dragStartLpY;
    private float lastRawX, lastRawY;
    private long lastMoveAt;
    private float dragVelX, dragVelY;
    private final Runnable longPressTask = new Runnable() {
        @Override public void run() {
            if (!nativeDragging || dragMoved) return;
            longFired = true;
            showRadial();
        }
    };

    private android.app.Dialog radialDialog;

    /** 长按轮盘：动作 / 聊天 / 设置 */
    private void showRadial() {
        ui.post(() -> {
            try {
                if (radialDialog != null && radialDialog.isShowing()) return;
                android.app.Dialog d = new android.app.Dialog(
                        this, android.R.style.Theme_Translucent_NoTitleBar);
                d.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
                d.setContentView(R.layout.dialog_radial);
                d.setCanceledOnTouchOutside(true);

                android.view.Window w = d.getWindow();
                if (w != null) {
                    w.setBackgroundDrawableResource(android.R.color.transparent);
                    w.setLayout(android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                                android.view.ViewGroup.LayoutParams.MATCH_PARENT);
                    w.setDimAmount(0.45f);
                    w.addFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND);
                }

                d.findViewById(R.id.btnActions).setOnClickListener(v -> {
                    d.dismiss();
                    openPanelSafe("act");
                });
                d.findViewById(R.id.btnChat).setOnClickListener(v -> {
                    d.dismiss();
                    openPanelSafe("chat");
                });
                d.findViewById(R.id.btnSettings).setOnClickListener(v -> {
                    d.dismiss();
                    openPanelSafe("set");
                });

                d.setOnDismissListener(dd -> radialDialog = null);
                radialDialog = d;
                d.show();
            } catch (Exception e) {
                android.util.Log.w("PetService", "轮盘失败: " + e.getMessage());
                openPanelSafe("");
            }
        });
    }

    private void attachNativeDrag() {
        web.setOnTouchListener((v, ev) -> {
            switch (ev.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: {
                    nativeDragging = true;
                    dragMoved = false;
                    longFired = false;
                    downRawX = ev.getRawX();
                    downRawY = ev.getRawY();
                    lastRawX = downRawX;
                    lastRawY = downRawY;
                    lastMoveAt = System.currentTimeMillis();
                    dragVelX = 0;
                    dragVelY = 0;
                    dragStartLpX = posX;
                    dragStartLpY = posY;
                    ui.removeCallbacks(longPressTask);
                    ui.postDelayed(longPressTask, LONG_PRESS_MS);
                    eval("window.__petDown && window.__petDown()");
                    return true;
                }
                case MotionEvent.ACTION_MOVE: {
                    if (!nativeDragging) return true;
                    float rx = ev.getRawX(), ry = ev.getRawY();
                    float dx = rx - downRawX, dy = ry - downRawY;
                    if (!dragMoved && Math.hypot(dx, dy) > DRAG_SLOP_PX) {
                        dragMoved = true;
                        ui.removeCallbacks(longPressTask);
                    }
                    // 速度用屏幕坐标算，不受窗口移动影响
                    long now = System.currentTimeMillis();
                    long dt = now - lastMoveAt;
                    if (dt > 8) {
                        dragVelX = (rx - lastRawX) / dt * 1000f * 0.5f;
                        dragVelY = (ry - lastRawY) / dt * 1000f * 0.5f;
                        lastRawX = rx; lastRawY = ry; lastMoveAt = now;
                    }
                    posX = clampInt((int) (dragStartLpX + dx), 0, Math.max(0, screenW - winW));
                    posY = clampInt((int) (dragStartLpY + dy), 0, Math.max(0, screenH - winH));
                    applyWindowPos();
                    return true;
                }
                case MotionEvent.ACTION_UP: {
                    ui.removeCallbacks(longPressTask);
                    if (!nativeDragging) return true;
                    nativeDragging = false;
                    Prefs.setLastPos(PetService.this, posX, posY);
                    if (!dragMoved && !longFired) {
                        eval("window.__petTap && window.__petTap()");
                    } else if (dragMoved) {
                        float vx = Math.max(-1400f, Math.min(1400f, dragVelX));
                        float vy = Math.max(-1800f, Math.min(1800f, dragVelY));
                        // 把最终位置和初速度交回 JS，由它接管物理
                        eval("window.__petRelease && window.__petRelease("
                                + posX + "," + posY + ","
                                + (int) vx + "," + (int) vy + ")");
                    }
                    return true;
                }
                case MotionEvent.ACTION_CANCEL: {
                    ui.removeCallbacks(longPressTask);
                    nativeDragging = false;
                    eval("window.__petRelease && window.__petRelease("
                            + posX + "," + posY + ",0,0)");
                    return true;
                }
            }
            return false;
        });
    }

    private static int clampInt(int v, int lo, int hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    /** 把 posX/posY 真正写到窗口上（主线程） */
    private void applyWindowPos() {
        ui.post(() -> {
            if (web == null || lp == null) return;
            lp.x = posX;
            lp.y = posY;
            try { wm.updateViewLayout(web, lp); } catch (Exception ignored) {}
        });
    }

    private void openPanelSafe(String tab) {
        ui.post(() -> {
            try {
                Intent i = new Intent(PetService.this, PanelActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                i.putExtra("tab", tab);
                startActivity(i);
            } catch (Exception ignored) {}
        });
    }

    private void eval(String js) {
        if (web == null) return;
        try { web.evaluateJavascript(js, null); } catch (Exception ignored) {}
    }

    // ---------------- 生命周期 ----------------

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        INSTANCE = null;
        if (tts != null) tts.shutdown();
        if (web != null) {
            try {
                if (lp != null) Prefs.setLastPos(this, posX, posY);
                wm.removeView(web);
            } catch (Exception ignored) {}
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    // ---------------- 便捷方法 ----------------

    public static void start(Context c) {
        Intent i = new Intent(c, PetService.class);
        i.setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) c.startForegroundService(i);
        else c.startService(i);
    }

    public static void stop(Context c) {
        Intent i = new Intent(c, PetService.class);
        i.setAction(ACTION_STOP);
        c.startService(i);
    }

    /** 小工具：把 assets 读成字符串 */
    static final class Assets {
        static String read(Context c, String name) {
            try (java.io.InputStream in = c.getAssets().open(name)) {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                return new String(bo.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
            } catch (Exception e) {
                return "{}";
            }
        }
    }
}
