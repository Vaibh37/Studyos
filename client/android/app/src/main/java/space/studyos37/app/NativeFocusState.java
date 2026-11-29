package space.studyos37.app;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A device-side projection of the existing Focus run, not a second session or
 * source of XP. Persist only timing/identity, never subject or group content.
 */
final class NativeFocusState {
    static final String OPEN = "space.studyos37.app.OPEN_FOCUS";
    static final String PAUSE = "space.studyos37.app.PAUSE_FOCUS";
    static final String RESUME = "space.studyos37.app.RESUME_FOCUS";
    static final String ALARM = "space.studyos37.app.FOCUS_ALARM";
    static final String CHANNEL = "studyos_focus";
    private static final String COMPLETE_CHANNEL = "studyos_focus_complete";
    private static final int NOTIFICATION_ID = 3737;
    private static final int COMPLETE_ID = 3738;

    private NativeFocusState() {}
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("studyos_native_focus_v1", Context.MODE_PRIVATE);
    }
    static synchronized String scope(Context c) { return prefs(c).getString("scope", ""); }
    static synchronized JSONObject read(Context c) {
        try { return new JSONObject(prefs(c).getString("state", "{}")); }
        catch (JSONException e) { return new JSONObject(); }
    }
    private static void write(Context c, JSONObject state) {
        prefs(c).edit().putString("state", state.toString()).commit();
    }
    private static void put(JSONObject o, String key, Object value) {
        try { o.put(key, value); } catch (JSONException e) { throw new IllegalArgumentException(e); }
    }
    static boolean isActive(JSONObject s) {
        return !s.optString("runId").isEmpty() &&
            ("running".equals(s.optString("status")) || "paused".equals(s.optString("status")));
    }
    static int remaining(JSONObject s) {
        if ("running".equals(s.optString("status"))) return FocusClock.remaining(s.optLong("targetEndAt"), System.currentTimeMillis());
        return Math.max(0, Math.min(FocusClock.MAX_SECONDS, s.optInt("remainingSeconds")));
    }
    static synchronized void activate(Context c, String newScope) {
        if (scope(c).equals(newScope)) return;
        prefs(c).edit().putString("scope", newScope).remove("state").commit();
        StudyOverviewWidget.clear(c);
        StudyAgenda.clear(c);
        PomodoroClock.clear(c);
        AmbientService.stop(c);
        refresh(c);
    }
    static synchronized void acknowledgePersonal(Context c,String scope,String id){if(!scope.isEmpty()&&scope.equals(scope(c))&&id.startsWith("personal-")&&id.equals(read(c).optString("runId"))){prefs(c).edit().remove("state").commit();refresh(c);}}
    static synchronized boolean startPersonal(Context c) {
        if(scope(c).isEmpty()||isActive(read(c))||PomodoroClock.active(c))return false;
        long now=System.currentTimeMillis();int minutes=StrictFocus.prefs(c).getInt("minutes",25);
        JSONObject state=new JSONObject();
        put(state,"runId","personal-"+java.util.UUID.randomUUID());put(state,"status","running");
        put(state,"startedAt",new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX",java.util.Locale.US).format(new java.util.Date(now)));
        put(state,"plannedMinutes",minutes);put(state,"targetEndAt",now+minutes*60000L);put(state,"remainingSeconds",minutes*60);
        put(state,"revision",1);put(state,"controllable",true);put(state,"awaitingImport",true);
        write(c,state);refresh(c);NativeFocus.changed(c);return true;
    }
    static synchronized JSONObject sync(Context c, String owner, JSONObject proposed) {
        if (owner.isEmpty() || !scope(c).equals(owner)) return new JSONObject();
        JSONObject current = read(c);
        if (current.optBoolean("awaitingImport") && !current.optString("runId").equals(proposed.optString("runId"))) return current;
        if (!isActive(proposed)) {
            prefs(c).edit().remove("state").commit();
            refresh(c);
            return new JSONObject();
        }
        if (current.optString("runId").equals(proposed.optString("runId")) &&
            current.optLong("revision") > proposed.optLong("revision")) {
            if (proposed.optBoolean("controllable", true)) return current;
            // A save already in flight is authoritative; don't let a pending
            // native control restart it or replace an uncertain write.
            put(proposed, "revision", current.optLong("revision"));
        }
        write(c, proposed);
        refresh(c);
        return proposed;
    }
    static synchronized boolean control(Context c, Intent intent) {
        JSONObject state = read(c);
        if (!isActive(state) || !scope(c).equals(intent.getStringExtra("scope")) ||
            !state.optString("runId").equals(intent.getStringExtra("runId"))) return false;
        if (!state.optBoolean("controllable", true)) return false;
        int left = remaining(state);
        if (left <= 0) { refresh(c); return false; }
        String action = intent.getAction();
        if (PAUSE.equals(action) && "running".equals(state.optString("status"))) {
            put(state, "status", "paused");
            put(state, "remainingSeconds", left);
            put(state, "targetEndAt", 0);
        } else if (RESUME.equals(action) && "paused".equals(state.optString("status"))) {
            put(state, "status", "running");
            put(state, "targetEndAt", FocusClock.resumeDeadline(left, System.currentTimeMillis()));
        } else return false;
        put(state, "revision", state.optLong("revision") + 1);
        write(c, state);
        refresh(c);
        return true;
    }
    static boolean exactAllowed(Context c) {
        AlarmManager manager = c.getSystemService(AlarmManager.class);
        return manager != null && (Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms());
    }
    private static PendingIntent broadcast(Context c, String action, JSONObject state, int code) {
        Intent intent = new Intent(c, FocusReceiver.class).setAction(action)
            .putExtra("scope", scope(c)).putExtra("runId", state.optString("runId"));
        return PendingIntent.getBroadcast(c, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent open(Context c) {
        Intent intent = new Intent(c, MainActivity.class).setAction(OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 40, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private static void schedule(Context c, JSONObject state) {
        AlarmManager alarm = c.getSystemService(AlarmManager.class);
        if (alarm == null) return;
        PendingIntent pending = broadcast(c, ALARM, state, 41);
        alarm.cancel(pending);
        if (!isActive(state) || !"running".equals(state.optString("status")) || remaining(state) == 0) return;
        long end = state.optLong("targetEndAt");
        try {
            if (exactAllowed(c)) alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, pending);
            else alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, pending);
        } catch (SecurityException denied) {
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, pending);
        }
    }
    private static void channels(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ongoing = new NotificationChannel(CHANNEL, "Focus timer", NotificationManager.IMPORTANCE_LOW);
        ongoing.setDescription("Live focus countdown and controls");
        ongoing.setShowBadge(false);
        manager.createNotificationChannel(ongoing);
        NotificationChannel complete = new NotificationChannel(COMPLETE_CHANNEL, "Focus complete", NotificationManager.IMPORTANCE_DEFAULT);
        complete.setDescription("Alerts when a focus timer ends");
        manager.createNotificationChannel(complete);
    }
    private static void notification(Context c, JSONObject s) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (!isActive(s)) { manager.cancel(NOTIFICATION_ID); manager.cancel(COMPLETE_ID); return; }
        channels(manager);
        if (!manager.areNotificationsEnabled()) return;
        if (remaining(s)>0 && !StrictFocus.prefs(c).getBoolean("countdown",true)) {manager.cancel(NOTIFICATION_ID);return;}
        int remaining = remaining(s);
        boolean complete = remaining == 0;
        boolean running = "running".equals(s.optString("status")) && !complete;
        manager.cancel(complete ? NOTIFICATION_ID : COMPLETE_ID);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, complete ? COMPLETE_CHANNEL : CHANNEL)
            .setSmallIcon(R.drawable.ic_focus_notification)
            .setContentTitle(complete ? "Focus timer complete" : running ? "Focus session" : "Focus paused")
            .setContentText(complete ? "Open StudyOS to review and save." : running ? "Your study session is running" : FocusClock.format(remaining) + " remaining")
            .setContentIntent(open(c)).setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(complete ? NotificationCompat.PRIORITY_DEFAULT : NotificationCompat.PRIORITY_LOW)
            .setOngoing(!complete).setAutoCancel(false).setShowWhen(running);
        if (running) b.setWhen(s.optLong("targetEndAt")).setUsesChronometer(true).setChronometerCountDown(true);
        if (!complete && s.optBoolean("controllable", true)) b.addAction(0, running ? "Pause" : "Resume", broadcast(c, running ? PAUSE : RESUME, s, running ? 42 : 43));
        b.addAction(0, complete || !s.optBoolean("controllable", true) ? "Review" : "Finish in app", open(c));
        try { manager.notify(complete ? COMPLETE_ID : NOTIFICATION_ID, b.build()); } catch (SecurityException ignored) { /* Permission denied. Timer still works. */ }
    }
    static synchronized void refresh(Context c) {
        JSONObject state = read(c);
        schedule(c, state);
        notification(c, state);
        widgets(c, state);
        FocusTile.refresh(c);
        StrictFocus.refresh(c);
    }
    static synchronized void widgets(Context c, JSONObject s) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        int[] ids = manager.getAppWidgetIds(new ComponentName(c, FocusWidget.class));
        boolean active = isActive(s);
        int seconds = remaining(s);
        boolean running = active && "running".equals(s.optString("status")) && seconds > 0;
        for (int id : ids) {
            RemoteViews view = new RemoteViews(c.getPackageName(), R.layout.focus_widget);
            view.setTextViewText(R.id.widget_status, !active ? "Ready to focus" : seconds == 0 ? "Timer complete" : running ? "Focus session" : "Paused");
            view.setViewVisibility(R.id.widget_clock, running ? View.VISIBLE : View.GONE);
            view.setViewVisibility(R.id.widget_time, running ? View.GONE : View.VISIBLE);
            view.setTextViewText(R.id.widget_time, active ? FocusClock.format(seconds) : "StudyOS");
            if (running) {
                long base = SystemClock.elapsedRealtime() + Math.max(0, s.optLong("targetEndAt") - System.currentTimeMillis());
                view.setChronometerCountDown(R.id.widget_clock, true);
                view.setChronometer(R.id.widget_clock, base, null, true);
            } else view.setChronometer(R.id.widget_clock, SystemClock.elapsedRealtime(), null, false);
            boolean review = seconds == 0 || !s.optBoolean("controllable", true);
            view.setTextViewText(R.id.widget_control, !active ? "Start focus" : review ? "Review" : running ? "Pause" : "Resume");
            view.setOnClickPendingIntent(R.id.widget_control, !active || review ? open(c) :
                broadcast(c, running ? PAUSE : RESUME, s, running ? 42 : 43));
            view.setOnClickPendingIntent(R.id.widget_open, open(c));
            manager.updateAppWidget(id, view);
        }
    }
}
