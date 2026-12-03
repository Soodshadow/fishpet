package cn.dspet.fish;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.appcompat.app.AppCompatActivity;

/**
 * 设置 / 对话面板。
 * 用 WebView 装 panel/index.html —— 和桌宠同一套视觉，改起来只动 HTML/CSS。
 */
public class PanelActivity extends AppCompatActivity {

    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
        setContentView(R.layout.activity_panel);

        // 卡片尺寸：屏宽 92%、屏高 82%，居中出现（不再是整页）
        android.view.View card = findViewById(R.id.panelCard);
        android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
        android.widget.FrameLayout.LayoutParams lp =
                (android.widget.FrameLayout.LayoutParams) card.getLayoutParams();
        lp.width = (int) (dm.widthPixels * 0.92f);
        lp.height = (int) (dm.heightPixels * 0.82f);
        card.setLayoutParams(lp);

        // 点遮罩空白处关闭
        findViewById(R.id.panelScrim).setOnClickListener(v -> finish());

        web = findViewById(R.id.panelWeb);
        web.setBackgroundColor(0x00000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        final androidx.webkit.WebViewAssetLoader loader = new androidx.webkit.WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new androidx.webkit.WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView v, android.webkit.WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }
        });
        web.addJavascriptInterface(new PanelBridge(), "PanelHost");
        web.loadUrl("https://appassets.androidplatform.net/assets/panel/index.html");

        String tab = getIntent() == null ? null : getIntent().getStringExtra("tab");
        if (tab != null) pendingTab = tab;
    }

    private String pendingTab;

    @Override
    public void onBackPressed() {
        if (web != null) {
            web.evaluateJavascript("window.__panelBack && window.__panelBack()", v -> {
                if ("true".equals(v)) return;
                finish();
            });
        } else {
            finish();
        }
    }

    private final class PanelBridge {

        @JavascriptInterface
        public String load() {
            // 一次性把所有设置给前端
            return "{"
                 + "\"petWidth\":" + Prefs.petWidthDp(PanelActivity.this) + ","
                 + "\"actMul\":" + Prefs.actMul(PanelActivity.this) + ","
                 + "\"talkMul\":" + Prefs.talkMul(PanelActivity.this) + ","
                 + "\"alpha\":" + Prefs.alpha(PanelActivity.this) + ","
                 + "\"edgeHide\":" + Prefs.edgeHide(PanelActivity.this) + ","
                 + "\"dsKey\":" + org.json.JSONObject.quote(Prefs.dsKey(PanelActivity.this)) + ","
                 + "\"dsModel\":" + org.json.JSONObject.quote(Prefs.dsModel(PanelActivity.this)) + ","
                 + "\"persona\":" + org.json.JSONObject.quote(Prefs.persona(PanelActivity.this)) + ","
                 + "\"ttsMode\":" + org.json.JSONObject.quote(Prefs.ttsMode(PanelActivity.this)) + ","
                 + "\"ttsRate\":" + Prefs.ttsRate(PanelActivity.this) + ","
                 + "\"volume\":" + Prefs.volume(PanelActivity.this) + ","
                 + "\"dsBase\":" + org.json.JSONObject.quote(Prefs.dsBase(PanelActivity.this)) + ","
                 + "\"autoStart\":" + Prefs.autoStart(PanelActivity.this) + ","
                 + "\"running\":" + PetService.running + ","
                 + "\"history\":" + Prefs.history(PanelActivity.this)
                 + "}";
        }

        @JavascriptInterface
        public void save(String json) {
            try {
                org.json.JSONObject o = new org.json.JSONObject(json);
                if (o.has("petWidth")) Prefs.setPetWidthDp(PanelActivity.this, o.getInt("petWidth"));
                if (o.has("actMul")) Prefs.setActMul(PanelActivity.this, (float) o.getDouble("actMul"));
                if (o.has("talkMul")) Prefs.setTalkMul(PanelActivity.this, (float) o.getDouble("talkMul"));
                if (o.has("alpha")) Prefs.setAlpha(PanelActivity.this, (float) o.getDouble("alpha"));
                if (o.has("edgeHide")) Prefs.setEdgeHide(PanelActivity.this, o.getBoolean("edgeHide"));
                if (o.has("dsKey")) Prefs.setDsKey(PanelActivity.this, o.getString("dsKey").trim());
                if (o.has("dsModel")) Prefs.setDsModel(PanelActivity.this, o.getString("dsModel").trim());
                if (o.has("persona")) Prefs.setPersona(PanelActivity.this, o.getString("persona"));
                if (o.has("ttsMode")) Prefs.setTtsMode(PanelActivity.this, o.getString("ttsMode"));
                if (o.has("ttsRate")) Prefs.setTtsRate(PanelActivity.this, (float) o.getDouble("ttsRate"));
                if (o.has("volume")) Prefs.setVolume(PanelActivity.this, (float) o.getDouble("volume"));
                if (o.has("dsBase")) Prefs.setDsBase(PanelActivity.this, o.getString("dsBase").trim());
                if (o.has("autoStart")) Prefs.setAutoStart(PanelActivity.this, o.getBoolean("autoStart"));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void restartPet() {
            runOnUiThread(() -> {
                PetService.stop(PanelActivity.this);
                web.postDelayed(() -> PetService.start(PanelActivity.this), 400);
            });
        }

        @JavascriptInterface
        public void startPet() {
            runOnUiThread(() -> PetService.start(PanelActivity.this));
        }

        @JavascriptInterface
        public void stopPet() {
            runOnUiThread(() -> PetService.stop(PanelActivity.this));
        }

        @JavascriptInterface
        public void close() {
            runOnUiThread(PanelActivity.this::finish);
        }

        @JavascriptInterface
        public void toast(String s) {
            runOnUiThread(() -> android.widget.Toast
                    .makeText(PanelActivity.this, s, android.widget.Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public String initialTab() {
            return pendingTab == null ? "" : pendingTab;
        }

        @JavascriptInterface
        public void clearHistory() {
            Prefs.setHistory(PanelActivity.this, "[]");
        }

        /** 动作面板用：分类 + 每个动作的中文名 */
        @JavascriptInterface
        public String listActions() {
            try {
                String cfg = readAsset("anim-config.json");
                String map = readAsset("anim-map.json");
                org.json.JSONObject c = new org.json.JSONObject(cfg);

                // names: 动作 id -> 中文名（原表是 名字 -> id，需要反转）
                org.json.JSONObject src = new org.json.JSONObject(map);
                org.json.JSONObject names = new org.json.JSONObject();
                java.util.Iterator<String> it = src.keys();
                while (it.hasNext()) {
                    String nm = it.next();
                    names.put(src.getString(nm), nm);
                }

                org.json.JSONObject out = new org.json.JSONObject();
                out.put("categories", c.optJSONArray("categories"));
                out.put("names", names);
                return out.toString();
            } catch (Exception e) {
                return "{\"categories\":[],\"names\":{}}";
            }
        }

        /** 点动作后让宠物播——交给 PetService 的 WebView 执行 */
        @JavascriptInterface
        public void playAction(String id) {
            PetService.playById(id);
        }

        private String readAsset(String name) throws Exception {
            java.io.InputStream in = getAssets().open(name);
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();
            return new String(bo.toByteArray(), "UTF-8");
        }
    }
}
