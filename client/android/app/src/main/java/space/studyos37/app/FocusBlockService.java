package space.studyos37.app;

import android.app.*;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.lang.ref.WeakReference;

/**
 * Opt-in foreground service: consult only transient package-resume events during
 * an active focus session. No Accessibility API, screen/keystroke access,
 * interaction with another app, or persistent usage-history collection.
 */
public class FocusBlockService extends Service {
    static final String END = "space.studyos37.app.END_PROTECTION";
    private static final int NOTIFICATION = 3790;
    private static WeakReference<FocusBlockService> instance = new WeakReference<>(null);
    private static volatile boolean studyOsVisible = false;
    private static boolean starting = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private View overlay;
    private String foreground = "";
    private long latestResume = 0, returnGrace = 0;
    private boolean running = false;
    private final Runnable tick = this::evaluate;

    static void appVisible(Context c, boolean visible) {
        studyOsVisible = visible;
        if (visible) {
            FocusBlockService service = instance.get();
            if (service != null) service.handler.post(() -> { service.hide(); service.foreground = ""; service.latestResume = System.currentTimeMillis(); });
        }
    }
    static synchronized void refresh(Context context) {
        Context c = context.getApplicationContext();
        FocusBlockService s = instance.get();
        boolean needed = StrictFocus.shouldMonitor(c);
        if (s != null) { s.handler.post(s::evaluate); return; }
        if (needed && !starting) {
            try {
                starting = true;
                ContextCompat.startForegroundService(c, new Intent(c, FocusBlockService.class));
            } catch (RuntimeException ex) {
                // Background-start restrictions are user-controlled; fail open.
                starting = false;
            }
        }
    }
    @Override public void onCreate() {
        super.onCreate();
        synchronized (FocusBlockService.class) { instance = new WeakReference<>(this); starting = false; }
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel("studyos_focus_protection", "Focus protection", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("While your chosen app blocking session is running.");
                nm.createNotificationChannel(ch);
            }
            PendingIntent end = PendingIntent.getService(this, 3791,
                new Intent(this, FocusBlockService.class).setAction(END), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new NotificationCompat.Builder(this, "studyos_focus_protection")
                .setSmallIcon(R.drawable.ic_focus_notification).setContentTitle("StudyOS focus protection")
                .setContentText("App blocking is active only during your focus session.")
                .setOngoing(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(NativeFocusState.open(this)).addAction(0, "Release blocking", end).build();
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTIFICATION, n);
            running = true;
            if (intent != null && END.equals(intent.getAction())) { StrictFocus.emergency(this); stopMonitoring(); }
            else evaluate();
        } catch (RuntimeException ex) { stopMonitoring(); }
        return START_NOT_STICKY;
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    private void stopMonitoring() {
        handler.removeCallbacks(tick);
        hide();
        running = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    private void evaluate() {
        handler.removeCallbacks(tick);
        if (!running) return;
        if (!StrictFocus.shouldMonitor(this)) { stopMonitoring(); return; }
        PowerManager power = getSystemService(PowerManager.class);
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (studyOsVisible || !power.isInteractive() || keyguard.isKeyguardLocked()) {
            hide();
            foreground = "";
        } else {
            long now = System.currentTimeMillis();
            if (now >= returnGrace) {
                try {
                    UsageStatsManager manager = getSystemService(UsageStatsManager.class);
                    // Usage-event delivery can lag. Scan a bounded overlapping window,
                    // accepting only new resume timestamps and retaining no history.
                    long from = now - 5000;
                    UsageEvents events = manager.queryEvents(from, now);
                    if (events == null) { hide(); foreground = ""; }
                    else {
                        UsageEvents.Event event = new UsageEvents.Event();
                        while (events.hasNextEvent()) {
                            events.getNextEvent(event);
                            // MOVE_TO_FOREGROUND / ACTIVITY_RESUMED have the same value.
                            if (event.getEventType() == UsageEvents.Event.ACTIVITY_RESUMED &&
                                event.getPackageName() != null && event.getTimeStamp() >= latestResume) {
                                foreground = event.getPackageName(); latestResume = event.getTimeStamp();
                            }
                        }
                    }
                    if (foreground.isEmpty() || !StrictFocus.blocked(this, foreground)) hide();
                    else if (overlay == null) show();
                } catch (RuntimeException ex) { hide(); foreground = ""; latestResume = now; }
            } else hide();
        }
        handler.postDelayed(tick, 750);
    }
    private void hide() {
        if (overlay != null) {
            try { getSystemService(WindowManager.class).removeView(overlay); } catch (RuntimeException ignored) {}
            overlay = null;
        }
    }
    private void show() {
        if (!Settings.canDrawOverlays(this)) return;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(40,40,40,40);
        box.setBackgroundColor(Color.rgb(13,20,30));
        TextView title = new TextView(this);
        title.setText("StudyOS · Focus session active");
        title.setTextColor(Color.WHITE); title.setTextSize(25); box.addView(title);
        TextView body = new TextView(this);
        body.setText("This app is outside your focus plan. You can return to StudyOS or release blocking at any time.");
        body.setTextColor(Color.LTGRAY); body.setGravity(Gravity.CENTER); body.setPadding(0,24,0,24); box.addView(body);
        Button back = new Button(this); back.setText("Return to StudyOS");
        back.setOnClickListener(v -> {
            returnGrace = System.currentTimeMillis() + 3000;
            try { startActivity(new Intent(this, MainActivity.class).setAction(NativeFocusState.OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)); }
            catch (RuntimeException ignored) {}
            hide();
        }); box.addView(back);
        Button emergency = new Button(this); emergency.setText("Release blocking");
        emergency.setOnClickListener(v -> { StrictFocus.emergency(this); stopMonitoring(); }); box.addView(emergency);
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(-1,-1,type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, android.graphics.PixelFormat.OPAQUE);
        try { getSystemService(WindowManager.class).addView(box, lp); overlay = box; }
        catch (RuntimeException ignored) {}
    }
    @Override public void onDestroy() {
        handler.removeCallbacksAndMessages(null); hide(); running = false;
        synchronized (FocusBlockService.class) { if (instance.get() == this) instance.clear(); starting = false; }
        super.onDestroy();
    }
}
