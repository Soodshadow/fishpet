package cn.dspet.fish;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/** 给模型用的「现在是什么时候」，避免她算错日期。 */
public final class TimeCn {

    private static final String[] WEEK = {"日", "一", "二", "三", "四", "五", "六"};

    public static String now() {
        Calendar c = Calendar.getInstance();
        int hour = c.get(Calendar.HOUR_OF_DAY);
        String slot;
        if (hour < 5) slot = "深夜";
        else if (hour < 8) slot = "清晨";
        else if (hour < 11) slot = "上午";
        else if (hour < 13) slot = "中午";
        else if (hour < 17) slot = "下午";
        else if (hour < 19) slot = "傍晚";
        else if (hour < 23) slot = "晚上";
        else slot = "深夜";

        String date = new SimpleDateFormat("yyyy年M月d日", Locale.CHINA).format(new Date());
        String time = new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date());
        String week = "星期" + WEEK[c.get(Calendar.DAY_OF_WEEK) - 1];
        boolean weekend = c.get(Calendar.DAY_OF_WEEK) == Calendar.SATURDAY
                || c.get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY;

        return date + " " + week + " " + time + "，" + slot + "，" + (weekend ? "周末" : "工作日");
    }

    private TimeCn() {}
}
