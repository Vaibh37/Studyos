package space.studyos37.app;

import android.app.*;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.Set;

/** User-initiated, local-only app blocking. No Accessibility or screen content access. */
public class FocusBlockService extends Service {
    static final String END = "space.studyos37.app.END_PROTECTION";
    private static final int NOTIFICATION = 3790;
    private static final long POLL = 350, WINDOW = 30000;
    private static WeakReference<FocusBlockService> instance = new WeakReference<>(null);
    private static volatile boolean studyOsVisible;
    private static volatile long departureAt;
    private static volatile String testState="idle", signal="waiting";
    private static String testPackage="";
    private static long testDeadline;
    private static boolean testDetected, testAttached, testReturnRequested;
    private static volatile int polls;
    private static volatile String serviceState="idle", serviceIssue="";
    private static boolean starting;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final FocusProtectionPolicy.Foreground foreground=new FocusProtectionPolicy.Foreground();
    private Set<String> essential=Collections.emptySet(), launchable=Collections.emptySet();
    private long roleRefresh=0, monitoringSince=0;
    private boolean running, suspended=true;
    private View overlay;
    private String overlayPackage="";
    private final Runnable tick = this::evaluate;
    private final Runnable automaticReturn = () -> {
        if(overlay!=null && overlay.isShown() && !studyOsVisible && overlayPackage.equals(foreground.pkg)
            && StrictFocus.shouldMonitor(this) && StrictFocus.autoReturn(this)
            && StrictFocus.blocked(this,foreground.pkg,essential,launchable)) returnToStudyOS();
    };
    static boolean isRunning(){return "active".equals(serviceState);}
    static String state(){return serviceState;}
    static String issue(){return serviceIssue;}
    static String testState(){return testState;}
    static String signal(){return signal;}
    static int polls(){return polls;}
    private static void test(Context c,String stage){
        if(!stage.equals(testState)){testState=stage;NativeExperience.changed(c);}
    }
    static void beginTest(Context c,String pkg) {
        testPackage=pkg;testDeadline=SystemClock.elapsedRealtime()+16000;
        testDetected=false;testAttached=false;testReturnRequested=false;test(c,"launching");
    }
    static void cancelTest(Context c,String reason){testPackage="";testDeadline=0;test(c,reason);}
    private static void checkTestTimeout(Context c){
        if(!testPackage.isEmpty()&&SystemClock.elapsedRealtime()>=testDeadline){
            cancelTest(c,testAttached?"overlay_only":testDetected?"detected_no_overlay":"no_event");
        }
    }
    private static void report(Context c,String state,String issue){
        boolean changed=!state.equals(serviceState)||!issue.equals(serviceIssue);
        serviceState=state;serviceIssue=issue;
        if(changed)NativeExperience.changed(c);
    }
    static void appVisible(Context c, boolean visible) {
        studyOsVisible=visible;
        if(!visible)departureAt=System.currentTimeMillis();
        if(visible&&!testPackage.isEmpty()&&testAttached)cancelTest(c,testReturnRequested?"returned":"overlay_only");
        FocusBlockService s=instance.get();
        if(s!=null)s.handler.post(()->{
            if(visible){s.hide();s.foreground.reset(System.currentTimeMillis());}
            else{s.suspended=false;s.foreground.reset(departureAt-250);signal="waiting";}
            s.evaluate();
        });
        // The last visible activity is still eligible to start the service.
        // Request it before onPause completes, not after the app is hidden.
        if(!visible)refresh(c);
    }
    static void refresh(Context context) {
        Context c=context.getApplicationContext();
        boolean needed=StrictFocus.shouldMonitor(c);
        FocusBlockService s;
        synchronized(FocusBlockService.class){
            s=instance.get();
            if(s==null){
                if(!needed){if(!starting)report(c,"idle","");return;}
                if(starting)return;
                starting=true;
            }
        }
        if(s!=null){s.handler.post(s::evaluate);return;}
        try{
            report(c,"starting","");
            ContextCompat.startForegroundService(c,new Intent(c,FocusBlockService.class));
        }catch(RuntimeException ex){
            synchronized(FocusBlockService.class){starting=false;}
            report(c,"failed","Android did not allow the protection service to start. Open StudyOS and resume your focus session.");
        }
    }
    @Override public void onCreate(){
        super.onCreate();
        synchronized(FocusBlockService.class){instance=new WeakReference<>(this);starting=false;}
        monitoringSince=System.currentTimeMillis();polls=0;signal="waiting";
        foreground.reset(monitoringSince-500);
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        try{
            NotificationManager nm=getSystemService(NotificationManager.class);
            if(Build.VERSION.SDK_INT>=26){
                NotificationChannel ch=new NotificationChannel("studyos_focus_protection","Focus protection",NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Active only during your chosen focus session.");nm.createNotificationChannel(ch);
            }
            PendingIntent end=PendingIntent.getService(this,3791,new Intent(this,FocusBlockService.class).setAction(END),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n=new NotificationCompat.Builder(this,"studyos_focus_protection")
                .setSmallIcon(R.drawable.ic_focus_notification).setContentTitle("StudyOS focus protection")
                .setContentText("Monitoring during your focus session.")
                .setOngoing(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(NativeFocusState.open(this)).addAction(0,"Release blocking",end).build();
            if(Build.VERSION.SDK_INT>=34)startForeground(NOTIFICATION,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTIFICATION,n);
            running=true;
            if(intent!=null&&END.equals(intent.getAction())){StrictFocus.emergency(this);stopMonitoring(false);}
            else{report(this,"active","");evaluate();}
        }catch(RuntimeException ex){
            report(this,"failed","Android could not start foreground protection.");
            stopMonitoring(true);
        }
        return running&&StrictFocus.shouldMonitor(this)?START_STICKY:START_NOT_STICKY;
    }
    @Override public IBinder onBind(Intent intent){return null;}
    private void stopMonitoring(boolean preserveError){
        handler.removeCallbacks(tick);hide();running=false;
        if(!testPackage.isEmpty())cancelTest(this,"stopped");
        if(!preserveError)report(this,"idle","");
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    private void evaluate(){
        handler.removeCallbacks(tick);
        if(!running)return;
        checkTestTimeout(this);
        if(!StrictFocus.shouldMonitor(this)){stopMonitoring(false);return;}
        PowerManager power=getSystemService(PowerManager.class);
        KeyguardManager keyguard=getSystemService(KeyguardManager.class);
        long now=System.currentTimeMillis();
        if(studyOsVisible||power==null||!power.isInteractive()||keyguard==null||keyguard.isKeyguardLocked()){
            hide();foreground.reset(now);suspended=true;
        }else{
            if(suspended){foreground.reset(Math.max(monitoringSince-500,now-2000));suspended=false;}
            try{
                if(now>=roleRefresh){
                    essential=StrictFocus.essentialPackages(this);
                    launchable=StrictFocus.launchablePackages(this);
                    roleRefresh=now+10000;
                }
                UsageStatsManager manager=getSystemService(UsageStatsManager.class);
                long start=Math.max(Math.max(monitoringSince-500,departureAt-250),now-WINDOW);
                // Only resume/pause events are needed; never query screen contents.
                UsageEvents events=null;
                if(manager!=null){
                    if(Build.VERSION.SDK_INT>=35)events=manager.queryEvents(new android.app.usage.UsageEventsQuery.Builder(start,now)
                        .setEventTypes(UsageEvents.Event.ACTIVITY_RESUMED,UsageEvents.Event.ACTIVITY_PAUSED).build());
                    else events=manager.queryEvents(start,now);
                }
                polls++;
                if(events==null){hide();foreground.reset(now);report(this,"active","Android usage events are temporarily unavailable.");}
                else{
                    UsageEvents.Event event=new UsageEvents.Event();
                    while(events.hasNextEvent()){
                        events.getNextEvent(event);
                        int type=event.getEventType();
                        if(type==UsageEvents.Event.ACTIVITY_RESUMED||type==UsageEvents.Event.ACTIVITY_PAUSED)
                            foreground.accept(event.getPackageName(),event.getClassName(),event.getTimeStamp(),type==UsageEvents.Event.ACTIVITY_RESUMED);
                    }
                    signal=foreground.pkg.isEmpty()?"waiting":essential.contains(foreground.pkg)?"essential":launchable.contains(foreground.pkg)?"app_detected":"unclassified";
                    if(!testPackage.isEmpty()&&testPackage.equals(foreground.pkg)&&!testAttached){testDetected=true;test(this,"detected");}
                    if(!StrictFocus.blocked(this,foreground.pkg,essential,launchable)){
                        hide();report(this,"active","");
                    }else{
                        if(!overlayPackage.equals(foreground.pkg))hide();
                        if(overlay==null)show(foreground.pkg);
                    }
                }
            }catch(RuntimeException ex){
                hide();foreground.reset(now);report(this,"active","Android usage detection is temporarily unavailable.");
            }
        }
        handler.postDelayed(tick,POLL);
    }
    private void hide(){
        handler.removeCallbacks(automaticReturn);
        if(overlay!=null){
            try{getSystemService(WindowManager.class).removeView(overlay);}catch(RuntimeException ignored){}
            overlay=null;overlayPackage="";
        }
    }
    private void returnToStudyOS(){
        // Keep the visible overlay in place until StudyOS actually resumes.
        // Android may refuse a background activity launch; the release button
        // must remain available in that case.
        try{
            if(!testPackage.isEmpty()&&testAttached){testReturnRequested=true;test(this,"return_requested");}
            startActivity(new Intent(this,MainActivity.class).setAction(NativeFocusState.OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP));
        }catch(RuntimeException ex){if(!testPackage.isEmpty())cancelTest(this,"overlay_only");report(this,"active","Android did not permit automatic return. Tap Release blocking to exit.");}
    }
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable background(int color,int stroke){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(14));
        if(stroke!=0)d.setStroke(dp(1),stroke);return d;
    }
    private TextView text(String value,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);t.setGravity(Gravity.CENTER);
        if(bold)t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        return t;
    }
    private void add(LinearLayout parent,View child,int top){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(top);parent.addView(child,p);
    }
    private Button button(String label,boolean primary){
        Button b=new Button(this);b.setText(label);b.setTextSize(15);b.setAllCaps(false);
        b.setMinHeight(dp(52));b.setTextColor(primary?0xff111714:0xffe5e7eb);
        b.setBackground(background(primary?0xffd6ebd9:0xff202923,primary?0:0xff3a3b40));
        b.setBackgroundTintList(ColorStateList.valueOf(primary?0xffd6ebd9:0xff202923));
        b.setPadding(dp(12),dp(12),dp(12),dp(12));return b;
    }
    private void show(String pkg){
        if(!Settings.canDrawOverlays(this))return;
        if(studyOsVisible||!StrictFocus.shouldMonitor(this))return;
        ScrollView screen=new ScrollView(this);screen.setFillViewport(true);screen.setBackgroundColor(0xff111714);
        LinearLayout center=new LinearLayout(this);center.setOrientation(LinearLayout.VERTICAL);center.setGravity(Gravity.CENTER);center.setPadding(dp(28),dp(32),dp(28),dp(32));
        screen.addView(center,new ScrollView.LayoutParams(-1,-1));
        LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setGravity(Gravity.CENTER);
        int width=Math.min(getResources().getDisplayMetrics().widthPixels-dp(56),dp(360));
        center.addView(box,new LinearLayout.LayoutParams(Math.max(dp(160),width),-2));
        ImageView mark=new ImageView(this);mark.setImageResource(R.drawable.ic_focus_notification);mark.setPadding(dp(19),dp(19),dp(19),dp(19));mark.setColorFilter(0xffd5e8d7);mark.setBackground(background(0xff20352c,0xff375446));
        LinearLayout.LayoutParams logo=new LinearLayout.LayoutParams(dp(68),dp(68));box.addView(mark,logo);
        add(box,text("FOCUS SESSION",11,0xffa5a6ae,true),24);
        add(box,text("Back to studying?",28,Color.WHITE,true),14);
        add(box,text("This app is blocked until your focus session ends. Your timer is still running.",15,0xffb5b6bf,false),12);
        if(StrictFocus.autoReturn(this))add(box,text("Returning to your timer…",13,0xffb5b6bf,true),20);
        Button back=button("Return to StudyOS",true);back.setOnClickListener(v->{handler.removeCallbacks(automaticReturn);returnToStudyOS();});add(box,back,30);
        Button release=button("Release blocking",false);release.setOnClickListener(v->{StrictFocus.emergency(this);stopMonitoring(false);});add(box,release,10);
        add(box,text("You can always release protection. Calls and system settings remain accessible.",12,0xff92949d,false),18);
        int type=Build.VERSION.SDK_INT>=26?WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY:WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams lp=new WindowManager.LayoutParams(-1,-1,type,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,android.graphics.PixelFormat.OPAQUE);
        try{
            getSystemService(WindowManager.class).addView(screen,lp);overlay=screen;overlayPackage=pkg;report(this,"active","");
            screen.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                @Override public void onViewAttachedToWindow(View v){markAttached(pkg);}
                @Override public void onViewDetachedFromWindow(View v){}
            });
            if(screen.isAttachedToWindow())markAttached(pkg);
            if(StrictFocus.autoReturn(this))handler.postDelayed(automaticReturn,1500);
        }catch(RuntimeException ex){if(pkg.equals(testPackage))cancelTest(this,"overlay_failed");report(this,"active","Android prevented StudyOS from displaying its focus overlay.");}
    }
    private void markAttached(String pkg){
        if(pkg.equals(testPackage)){testAttached=true;test(this,"overlay_attached");}
    }
    @Override public void onDestroy(){
        handler.removeCallbacksAndMessages(null);hide();running=false;
        if(!"failed".equals(serviceState))report(this,"idle","");
        synchronized(FocusBlockService.class){if(instance.get()==this)instance.clear();starting=false;}
        super.onDestroy();
    }
}
