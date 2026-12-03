package cn.dspet.fish;

import android.content.Context;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;

import java.util.Locale;
import java.util.UUID;

/**
 * 语音播报。
 *
 * 当前实现：系统 TTS（离线、免费、无 Key）。
 * 之所以先做这个：它能把「说话」这条链路完整跑通——气泡出字、语音同时出。
 * 想换成云端音色（更自然）时，只要在 speak() 里改走网络合成 + MediaPlayer 播放，
 * 其余调用方一行都不用动。
 */
public class Tts {

    private static final String TAG = "Tts";

    private final Context ctx;
    private TextToSpeech engine;
    private volatile boolean ready = false;

    public Tts(Context c) {
        ctx = c.getApplicationContext();
        engine = new TextToSpeech(ctx, status -> {
            if (status == TextToSpeech.SUCCESS) {
                int r = engine.setLanguage(Locale.CHINA);
                ready = r != TextToSpeech.LANG_MISSING_DATA
                        && r != TextToSpeech.LANG_NOT_SUPPORTED;
                if (!ready) Log.w(TAG, "中文语音包不可用");
                engine.setSpeechRate(Prefs.ttsRate(ctx));
                engine.setPitch(1.12f);   // 稍微偏高，更像小姑娘
            } else {
                Log.w(TAG, "TTS init failed: " + status);
            }
        });
        engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) {}
            @Override public void onError(String id) {}
        });
    }

    public void speak(String text) {
        if (text == null || text.isEmpty()) return;
        if ("off".equals(Prefs.ttsMode(ctx))) return;
        if (!ready) return;

        // 去掉括号里的动作描述、表情符号，念出来更自然
        String clean = text
                .replaceAll("[（(][^）)]{0,20}[）)]", "")
                .replaceAll("[~～]", "。")
                .trim();
        if (clean.isEmpty()) return;

        engine.setSpeechRate(Prefs.ttsRate(ctx));
        engine.speak(clean, TextToSpeech.QUEUE_FLUSH, ttsParams(), UUID.randomUUID().toString());
    }

    /**
     * TTS 的音量只能通过 speak() 的 Bundle 传（TextToSpeech 没有 setVolume）。
     */
    private android.os.Bundle ttsParams() {
        android.os.Bundle b = new android.os.Bundle();
        float v = Math.max(0f, Math.min(1f, Prefs.volume(ctx)));
        b.putFloat(android.speech.tts.TextToSpeech.Engine.KEY_PARAM_VOLUME, v);
        return b;
    }

    public void stop() {
        if (engine != null) engine.stop();
    }

    public void shutdown() {
        if (engine != null) {
            engine.stop();
            engine.shutdown();
            engine = null;
        }
    }
}
