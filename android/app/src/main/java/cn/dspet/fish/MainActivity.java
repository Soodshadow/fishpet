package cn.dspet.fish;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Button;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

public class MainActivity extends AppCompatActivity {

    private static final int REQ_OVERLAY = 1001;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.activity_main);

        Button btnStart = findViewById(R.id.btnStart);
        Button btnStop = findViewById(R.id.btnStop);
        Button btnSetting = findViewById(R.id.btnSetting);

        btnStart.setOnClickListener(v -> {
            if (!canOverlay()) { askOverlay(); return; }
            PetService.start(this);
            Toast.makeText(this, "小鱼出来了～", Toast.LENGTH_SHORT).show();
        });

        btnStop.setOnClickListener(v -> {
            PetService.stop(this);
            Toast.makeText(this, "让她先休息一下", Toast.LENGTH_SHORT).show();
        });

        btnSetting.setOnClickListener(v -> {
            Intent i = new Intent(this, PanelActivity.class);
            i.putExtra("tab", "settings");
            startActivity(i);
        });

        if (canOverlay() && !PetService.running) {
            PetService.start(this);
        }
    }

    private boolean canOverlay() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return Settings.canDrawOverlays(this);
    }

    private void askOverlay() {
        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getPackageName()));
        try { startActivityForResult(i, REQ_OVERLAY); }
        catch (Exception e) { Toast.makeText(this, "请手动到设置里开启悬浮窗权限", Toast.LENGTH_LONG).show(); }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_OVERLAY && canOverlay()) PetService.start(this);
    }
}
