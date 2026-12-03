package cn.dspet.fish;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * DeepSeek 对话。走标准 /chat/completions（OpenAI 兼容）。
 * 历史只留最近 N 轮，存在 SharedPreferences 里。
 */
public class ChatApi {

    private static final String TAG = "ChatApi";
    private static final int MAX_TURNS = 12;

    public interface Cb { void onResult(String text); }

    private final Context ctx;
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());

    public ChatApi(Context c) { this.ctx = c.getApplicationContext(); }

    // ---------------- 对外 ----------------

    public void send(String userText, Cb cb) {
        String key = Prefs.dsKey(ctx);
        if (key.isEmpty()) {
            cb.onResult("还没填 DeepSeek Key 呢，去设置里填一下～");
            return;
        }
        pool.execute(() -> {
            try {
                List<Msg> hist = loadHistory();
                hist.add(new Msg("user", userText));

                JSONObject body = new JSONObject();
                body.put("model", Prefs.dsModel(ctx));
                body.put("stream", false);
                body.put("temperature", 1.1);
                body.put("max_tokens", 300);

                JSONArray msgs = new JSONArray();
                msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt()));
                // 只带最近 MAX_TURNS*2 条
                int from = Math.max(0, hist.size() - MAX_TURNS * 2);
                for (int i = from; i < hist.size(); i++) {
                    Msg m = hist.get(i);
                    msgs.put(new JSONObject().put("role", m.role).put("content", m.text));
                }
                body.put("messages", msgs);

                String reply = call(body, key);
                if (reply == null) {
                    cb.onResult("（连不上服务器…）");
                    return;
                }
                hist.add(new Msg("assistant", reply));
                saveHistory(hist);
                cb.onResult(reply);
            } catch (Exception e) {
                Log.e(TAG, "send failed", e);
                cb.onResult("（出错了：" + e.getClass().getSimpleName() + "）");
            }
        });
    }

    /** 主动说一句碎碎念（不写进历史） */
    public void whisper(Cb cb) {
        String key = Prefs.dsKey(ctx);
        if (key.isEmpty()) { cb.onResult(null); return; }
        pool.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("model", Prefs.dsModel(ctx));
                body.put("stream", false);
                body.put("temperature", 1.25);
                body.put("max_tokens", 80);

                JSONArray msgs = new JSONArray();
                msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt()));
                msgs.put(new JSONObject().put("role", "user")
                        .put("content", "现在 " + TimeCn.now() + "。随口碎碎念一句，20字以内，不要问问题。"));
                body.put("messages", msgs);

                String r = call(body, key);
                if (r != null) {
                    r = r.replace("\n", " ").trim();
                    if (r.length() > 40) r = r.substring(0, 40);
                }
                cb.onResult(r);
            } catch (Exception e) {
                Log.e(TAG, "whisper failed", e);
                cb.onResult(null);
            }
        });
    }

    public void clearHistory() {
        Prefs.setHistory(ctx, "[]");
    }

    // ---------------- HTTP ----------------

    private String call(JSONObject body, String key) {
        HttpURLConnection conn = null;
        try {
            URL u = new URL(Prefs.dsBase(ctx) + "/chat/completions");
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + key);

            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) { os.write(payload); }

            int code = conn.getResponseCode();
            InputStream is = code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream();
            String text = readAll(is);
            if (code < 200 || code >= 300) {
                Log.w(TAG, "http " + code + " " + text);
                return null;
            }
            JSONObject o = new JSONObject(text);
            JSONArray choices = o.optJSONArray("choices");
            if (choices == null || choices.length() == 0) return null;
            JSONObject msg = choices.getJSONObject(0).optJSONObject("message");
            return msg == null ? null : msg.optString("content", "").trim();
        } catch (Exception e) {
            Log.e(TAG, "call failed", e);
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readAll(InputStream is) throws Exception {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            char[] buf = new char[4096];
            int n;
            while ((n = br.read(buf)) > 0) sb.append(buf, 0, n);
        }
        return sb.toString();
    }

    private String systemPrompt() {
        return Prefs.persona(ctx)
                + "\n\n【当前时间】" + TimeCn.now()
                + "\n【规则】只输出你要说的那句话本身，不要加引号、不要加表情前缀、不要解释。";
    }

    // ---------------- 历史 ----------------

    private static final class Msg {
        final String role, text;
        Msg(String r, String t) { role = r; text = t; }
    }

    private List<Msg> loadHistory() {
        List<Msg> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(Prefs.history(ctx));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                out.add(new Msg(o.optString("r"), o.optString("t")));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private void saveHistory(List<Msg> h) {
        try {
            int from = Math.max(0, h.size() - MAX_TURNS * 2);
            JSONArray a = new JSONArray();
            for (int i = from; i < h.size(); i++) {
                Msg m = h.get(i);
                a.put(new JSONObject().put("r", m.role).put("t", m.text));
            }
            Prefs.setHistory(ctx, a.toString());
        } catch (Exception ignored) {}
    }

    public String historyJson() {
        return Prefs.history(ctx);
    }
}
