package space.studyos37.app;

import android.app.*;
import android.content.*;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** One device-local daily reminder, no network, content or account metadata. */
final class StudyReminder {
    static final String ACTION = "space.studyos37.app.STUDY_REMINDER";
    private static final int CODE = 3750;
    private static final String CHANNEL = "studyos_reminders";
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("studyos_v2_device", Context.MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).getBoolean("reminder", false); }
    static int minute(Context c) { return prefs(c).getInt("reminderMinute", 19 * 60); }
    static synchronized void configure(Context c, boolean enabled, int minute) {
        if (minute < 0 || minute >= 1440) throw new IllegalArgumentException("Invalid time");
        prefs(c).edit().putBoolean("reminder", enabled).putInt("reminderMinute", minute).commit();
        schedule(c);
    }
    static synchronized void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(c, CODE, new Intent(c, FocusReceiver.class).setAction(ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.cancel(pi);
        if (!enabled(c)) return;
        long at = ReminderClock.next(minute(c), System.currentTimeMillis());
        try {
            if (NativeFocusState.exactAllowed(c)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (SecurityException ex) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); }
    }
    static synchronized void fire(Context c) {
        if (!enabled(c)) return;
        schedule(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Study reminders", NotificationManager.IMPORTANCE_DEFAULT));
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_focus_notification).setContentTitle("Time to study")
            .setContentText("" + StudyAgenda.summary(c) + " · Open StudyOS to review.")
            .setContentIntent(NativeFocusState.open(c)).addAction(0, "Open Focus", NativeFocusState.open(c))
            .setAutoCancel(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        try { nm.notify(CODE, b.build()); } catch (SecurityException ignored) {}
    }
}
