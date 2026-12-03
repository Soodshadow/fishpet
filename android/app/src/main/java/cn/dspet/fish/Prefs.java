package cn.dspet.fish;

import android.content.Context;
import android.content.SharedPreferences;

/** 所有用户可调项集中在这里，读写 SharedPreferences。 */
public final class Prefs {

    private static final String FILE = "fish_pet";
    private static final SharedPreferences sp(Context c) {
        return c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    // ---------- 桌宠尺寸 ----------
    public static int petWidthDp(Context c) { return sp(c).getInt("pet_width_dp", 150); }
    public static void setPetWidthDp(Context c, int v) { sp(c).edit().putInt("pet_width_dp", v).apply(); }

    // ---------- 动作频率（0.2 ~ 3.0） ----------
    public static float actMul(Context c) { return sp(c).getFloat("act_mul", 1f); }
    public static void setActMul(Context c, float v) { sp(c).edit().putFloat("act_mul", v).apply(); }

    // ---------- 说话频率 ----------
    public static float talkMul(Context c) { return sp(c).getFloat("talk_mul", 1f); }
    public static void setTalkMul(Context c, float v) { sp(c).edit().putFloat("talk_mul", v).apply(); }

    // ---------- 整体透明度 ----------
    public static float alpha(Context c) { return sp(c).getFloat("alpha", 1f); }
    public static void setAlpha(Context c, float v) { sp(c).edit().putFloat("alpha", v).apply(); }

    // ---------- 贴边躲藏 ----------
    public static boolean edgeHide(Context c) { return sp(c).getBoolean("edge_hide", true); }
    public static void setEdgeHide(Context c, boolean v) { sp(c).edit().putBoolean("edge_hide", v).apply(); }

    // ---------- DeepSeek ----------
    public static String dsKey(Context c) { return sp(c).getString("ds_key", ""); }
    public static void setDsKey(Context c, String v) { sp(c).edit().putString("ds_key", v).apply(); }

    public static String dsModel(Context c) { return sp(c).getString("ds_model", "deepseek-chat"); }
    public static void setDsModel(Context c, String v) { sp(c).edit().putString("ds_model", v).apply(); }

    public static String dsBase(Context c) { return sp(c).getString("ds_base", "https://api.deepseek.com"); }
    public static void setDsBase(Context c, String v) { sp(c).edit().putString("ds_base", v).apply(); }

    // ---------- 人设 ----------
    public static String persona(Context c) {
        return sp(c).getString("persona",
            "你是主人手机桌面上的一只Q版蓝发小女仆小鱼。说话自然随意、短短一句（20字以内），"
          + "温柔乖巧带点俏皮，说人话不啰嗦，不要解释你自己，不要提你是AI。");
    }
    public static void setPersona(Context c, String v) { sp(c).edit().putString("persona", v).apply(); }

    // ---------- 语音 ----------
    /** off / android（系统 TTS） / 以后可扩展云端 */
    public static String ttsMode(Context c) { return sp(c).getString("tts_mode", "android"); }
    public static void setTtsMode(Context c, String v) { sp(c).edit().putString("tts_mode", v).apply(); }

    public static float volume(Context c) { return sp(c).getFloat("volume", 1.0f); }
    public static void setVolume(Context c, float v) { sp(c).edit().putFloat("volume", v).apply(); }

    public static float ttsRate(Context c) { return sp(c).getFloat("tts_rate", 1.0f); }
    public static void setTtsRate(Context c, float v) { sp(c).edit().putFloat("tts_rate", v).apply(); }

    // ---------- 开机自启 ----------
    public static boolean autoStart(Context c) { return sp(c).getBoolean("auto_start", false); }
    public static void setAutoStart(Context c, boolean v) { sp(c).edit().putBoolean("auto_start", v).apply(); }

    // ---------- 运行位置记忆 ----------
    public static int lastX(Context c) { return sp(c).getInt("last_x", -1); }
    public static int lastY(Context c) { return sp(c).getInt("last_y", -1); }
    public static void setLastPos(Context c, int x, int y) {
        sp(c).edit().putInt("last_x", x).putInt("last_y", y).apply();
    }

    // ---------- 对话历史（简易 JSON 数组字符串） ----------
    public static String history(Context c) { return sp(c).getString("history", "[]"); }
    public static void setHistory(Context c, String v) { sp(c).edit().putString("history", v).apply(); }

    private Prefs() {}
}
