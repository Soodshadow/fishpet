package cn.dspet.fish;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 读取 assets/anim-config.json —— 动作池的唯一数据源。
 * 视频文件放在 assets/webm/aNNN.webm，配置里用 aNNN 引用。
 */
public final class AnimCatalog {

    public final List<String> idle = new ArrayList<>();
    public final List<String> turn = new ArrayList<>();
    public final List<String> drag = new ArrayList<>();
    public final List<String> clicks = new ArrayList<>();
    public final List<String> whisper = new ArrayList<>();
    public final List<String> workStatus = new ArrayList<>();

    public static final class Move {
        public final String id;
        public final int minDist, maxDist;
        public final float leadSec, tailSec;
        Move(String id, int a, int b, float c, float d) {
            this.id = id; minDist = a; maxDist = b; leadSec = c; tailSec = d;
        }
    }
    public final List<Move> moves = new ArrayList<>();

    public static final class Category {
        public final String id;
        public final int weight;
        public final boolean noMirror;
        public final List<String> actions = new ArrayList<>();
        Category(String id, int w, boolean nm) { this.id = id; weight = w; noMirror = nm; }
    }
    public final List<Category> categories = new ArrayList<>();

    private static AnimCatalog INSTANCE;

    public static synchronized AnimCatalog get(Context c) {
        if (INSTANCE == null) INSTANCE = load(c);
        return INSTANCE;
    }

    private static AnimCatalog load(Context c) {
        AnimCatalog cat = new AnimCatalog();
        try {
            String json = readAsset(c.getAssets(), "anim-config.json");
            JSONObject o = new JSONObject(json);
            fill(o.optJSONArray("idle"), cat.idle);
            fill(o.optJSONArray("turn"), cat.turn);
            fill(o.optJSONArray("drag"), cat.drag);
            fill(o.optJSONArray("clicks"), cat.clicks);
            fill(o.optJSONArray("whisper"), cat.whisper);
            fill(o.optJSONArray("workStatus"), cat.workStatus);

            JSONArray mv = o.optJSONArray("moves");
            if (mv != null) for (int i = 0; i < mv.length(); i++) {
                JSONObject m = mv.optJSONObject(i);
                if (m == null) continue;
                cat.moves.add(new Move(
                        m.optString("id"),
                        m.optInt("minDist", 60),
                        m.optInt("maxDist", 200),
                        (float) m.optDouble("leadSec", 2),
                        (float) m.optDouble("tailSec", 2)));
            }

            JSONArray cs = o.optJSONArray("categories");
            if (cs != null) for (int i = 0; i < cs.length(); i++) {
                JSONObject cj = cs.optJSONObject(i);
                if (cj == null) continue;
                Category cc = new Category(cj.optString("id"), cj.optInt("weight", 10),
                        cj.optBoolean("noMirror", false));
                fill(cj.optJSONArray("actions"), cc.actions);
                if (!cc.actions.isEmpty()) cat.categories.add(cc);
            }
        } catch (Exception e) {
            android.util.Log.e("AnimCatalog", "load failed", e);
        }
        return cat;
    }

    private static void fill(JSONArray a, List<String> out) {
        if (a == null) return;
        for (int i = 0; i < a.length(); i++) {
            String s = a.optString(i, "");
            if (!s.isEmpty()) out.add(s);
        }
    }

    private static String readAsset(AssetManager am, String name) throws Exception {
        try (InputStream in = am.open(name)) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return new String(bo.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** 把动作名/id 转成给 WebView 用的相对 URL */
    public static String urlOf(String id) {
        return "webm/" + id + ".webm";
    }

    private AnimCatalog() {}
}
