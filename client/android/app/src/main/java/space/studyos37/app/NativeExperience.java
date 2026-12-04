package space.studyos37.app;

import android.app.StatusBarManager;
import android.content.*;
import android.graphics.drawable.Icon;
import android.os.*;
import android.view.HapticFeedbackConstants;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name="StudyOSDevice")
public class NativeExperience extends Plugin {
    private static WeakReference<NativeExperience> active = new WeakReference<>(null);
    @Override public void load() { active=new WeakReference<>(this); }
    @Override protected void handleOnDestroy() { if(active.get()==this) active.clear(); }
    static void changed(Context c) { NativeExperience p=active.get(); if(p!=null)p.getActivity().runOnUiThread(()->p.notifyListeners("deviceChanged",new JSObject())); }
    static void keyboardChanged(Context c, boolean visible) {
        NativeExperience p=active.get(); if(p!=null){JSObject value=new JSObject();value.put("visible",visible);p.notifyListeners("keyboardChanged",value);}
    }
    static void memoryPressure(Context c) {
        NativeExperience p=active.get();
        if(p!=null)p.getActivity().runOnUiThread(()->p.notifyListeners("memoryPressure",new JSObject()));
    }
    private MainActivity activity(){return (MainActivity)getActivity();}
    private JSObject status(){
        Context c=getContext();JSObject s=new JSObject();
        s.put("reminderEnabled",StudyReminder.enabled(c));s.put("reminderMinute",StudyReminder.minute(c));
        s.put("lockEnabled",activity().lockEnabled());s.put("lockAvailable",activity().lockAvailable());
        s.put("screenshotProtectionEnabled",activity().screenshotProtectionEnabled());
        s.put("haptics",StudyReminder.prefs(c).getBoolean("haptics",true));
        s.put("ambientPlaying",AmbientService.playing);s.put("ambientKind",AmbientService.kind);s.put("ambientVolume",AmbientService.volume);
        s.put("usageAllowed",StrictFocus.usageAllowed(c));s.put("overlayAllowed",StrictFocus.overlayAllowed(c));s.put("blockerAllowed",StrictFocus.usageAllowed(c)&&StrictFocus.overlayAllowed(c));s.put("dndAllowed",StrictFocus.dndAllowed(c));
        s.put("focusMode",StrictFocus.mode(c));s.put("focusPackages",new JSArray(new java.util.ArrayList<>(StrictFocus.packages(c))));
        s.put("focusDnd",StrictFocus.prefs(c).getBoolean("dnd",false));s.put("countdown",StrictFocus.prefs(c).getBoolean("countdown",true));s.put("focusMinutes",StrictFocus.prefs(c).getInt("minutes",25));
        s.put("agendaReminders",StudyAgenda.prefs(c).getBoolean("reminders",true));
        s.put("materialYou",StudyReminder.prefs(c).getBoolean("materialYou",false));
        s.put("materialAvailable",Build.VERSION.SDK_INT>=31);
        if(Build.VERSION.SDK_INT>=31)s.put("accent",String.format(java.util.Locale.US,"#%06X",0xFFFFFF & c.getColor(android.R.color.system_accent1_200)));
        s.put("pomodoro",PomodoroClock.status(c));
        s.put("protectionActive",StrictFocus.shouldMonitor(c) && FocusBlockService.isRunning());
        s.put("protectionRequested",StrictFocus.enabled(c)&&!"normal".equals(StrictFocus.mode(c)));
        s.put("protectionService",FocusBlockService.state());
        s.put("protectionIssue",FocusBlockService.issue());
        s.put("focusAutoReturn",StrictFocus.autoReturn(c));
        s.put("protectionTimerRunning",StrictFocus.timerRunning(c));
        s.put("protectionConfigured",StrictFocus.ownsConfig(c));
        s.put("protectionReleased",StrictFocus.timerRunning(c)&&StrictFocus.ownsConfig(c)&&!StrictFocus.enabled(c));
        s.put("protectionTest",FocusBlockService.testState());
        s.put("protectionSignal",FocusBlockService.signal());
        s.put("protectionPolls",FocusBlockService.polls());
        return s;
    }
    private void openAccess(PluginCall call,Intent intent,Intent fallback){
        getActivity().runOnUiThread(()->{
            try{startActivityForResult(call,intent,"protectionResult");}
            catch(RuntimeException e){
                try{startActivityForResult(call,fallback,"protectionResult");}
                catch(RuntimeException ex){call.reject("Android could not open this access setting.");}
            }
        });
    }
    @PluginMethod public void requestUsageAccess(PluginCall call){Intent i=new Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS);openAccess(call,i,i);}
    @PluginMethod public void requestOverlayAccess(PluginCall call){openAccess(call,new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,android.net.Uri.parse("package:"+getContext().getPackageName())),new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION));}
    @PluginMethod public void requestDnd(PluginCall call){Intent i=new Intent(android.provider.Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);openAccess(call,i,i);}
    @PluginMethod public void retryProtection(PluginCall call){getActivity().runOnUiThread(()->{FocusBlockService.refresh(getContext());call.resolve(status());});}
    @PluginMethod public void testProtection(PluginCall call){
        getActivity().runOnUiThread(()->{
            Context c=getContext();String pkg=call.getString("packageName","");
            if(!StrictFocus.shouldMonitor(c)||!FocusBlockService.isRunning()){call.reject("Start focus with app blocking enabled and both Android access grants.");return;}
            if(!StrictFocus.blocked(c,pkg,StrictFocus.essentialPackages(c),StrictFocus.launchablePackages(c))){call.reject("Choose an app that is blocked by your saved mode.");return;}
            Intent launch=c.getPackageManager().getLaunchIntentForPackage(pkg);
            if(launch==null){call.reject("Android could not open this app.");return;}
            FocusBlockService.beginTest(c,pkg);
            try{getActivity().startActivity(launch);call.resolve(status());}
            catch(RuntimeException e){FocusBlockService.cancelTest(c,"launch_failed");call.reject("Android could not open the test app.");}
        });
    }
    @com.getcapacitor.annotation.ActivityCallback private void protectionResult(PluginCall call,androidx.activity.result.ActivityResult result){if(call!=null){FocusBlockService.refresh(getContext());call.resolve(status());}}
    @PluginMethod public void listApps(PluginCall call){
        JSArray apps=new JSArray();android.content.pm.PackageManager pm=getContext().getPackageManager();
        java.util.Set<String> seen=new java.util.HashSet<>(), essential=StrictFocus.essentialPackages(getContext());
        for(android.content.pm.ResolveInfo r:pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)){
            String pkg=r.activityInfo.packageName;if(!seen.add(pkg)||essential.contains(pkg))continue;
            JSObject app=new JSObject();app.put("packageName",pkg);app.put("label",r.loadLabel(pm).toString());
            try{
                android.graphics.drawable.Drawable icon=r.loadIcon(pm);
                android.graphics.Bitmap bitmap=android.graphics.Bitmap.createBitmap(64,64,android.graphics.Bitmap.Config.ARGB_8888);
                icon.setBounds(0,0,64,64);icon.draw(new android.graphics.Canvas(bitmap));
                java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,bytes);bitmap.recycle();
                app.put("icon","data:image/png;base64,"+android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP));
            }catch(RuntimeException ignored){}
            apps.put(app);
        }
        JSObject out=new JSObject();out.put("apps",apps);call.resolve(out);
    }
    @PluginMethod public void configureProtection(PluginCall call){
        try{java.util.Set<String> packages=new java.util.HashSet<>();JSArray selected=call.getArray("packages",new JSArray());for(int i=0;i<selected.length();i++)packages.add(selected.getString(i));
        StrictFocus.configure(getContext(),call.getString("mode","normal"),packages,call.getBoolean("dnd",false),call.getInt("minutes",25),call.getBoolean("countdown",true),call.getBoolean("autoReturn",false));call.resolve(status());}catch(Exception e){call.reject(e.getMessage()==null?"Invalid focus settings":e.getMessage());}
    }
    @PluginMethod public void emergencyExit(PluginCall call){StrictFocus.emergency(getContext());call.resolve(status());}
    @PluginMethod public void getStatus(PluginCall call){call.resolve(status());}
    @PluginMethod public void reminder(PluginCall call){
        try { StudyReminder.configure(getContext(),call.getBoolean("enabled",false),call.getInt("minute",1140));StudyOverviewWidget.refresh(getContext());call.resolve(status()); }
        catch(RuntimeException ex){call.reject("Could not schedule reminder");}
    }
    @PluginMethod public void changeLock(PluginCall call){
        getActivity().runOnUiThread(()->activity().changeLock(call.getBoolean("enabled",false),ok->{if(ok)call.resolve(status());else call.reject("Device verification was cancelled or unavailable");}));
    }
    @PluginMethod public void changeScreenshotProtection(PluginCall call){
        Boolean enabled=call.getBoolean("enabled");
        if(enabled==null){call.reject("Screenshot protection setting is required");return;}
        getActivity().runOnUiThread(()->{
            if(activity().changeScreenshotProtection(enabled))call.resolve(status());
            else call.reject("Could not save screenshot protection");
        });
    }
    @PluginMethod public void hapticPreference(PluginCall call){StudyReminder.prefs(getContext()).edit().putBoolean("haptics",call.getBoolean("enabled",true)).apply();call.resolve(status());}
    @PluginMethod public void haptic(PluginCall call){
        if(StudyReminder.prefs(getContext()).getBoolean("haptics",true))getActivity().runOnUiThread(()->getActivity().getWindow().getDecorView().performHapticFeedback(
            Build.VERSION.SDK_INT>=30 && call.getBoolean("confirm",false)?HapticFeedbackConstants.CONFIRM:HapticFeedbackConstants.VIRTUAL_KEY));
        call.resolve();
    }
    @PluginMethod public void immersive(PluginCall call){getActivity().runOnUiThread(()->{activity().immersive(call.getBoolean("enabled",false));call.resolve();});}
    @PluginMethod public void playAmbient(PluginCall call){
        try {String kind=call.getString("kind","rain");if(!AmbientService.valid(kind)){call.reject("Invalid sound");return;}AmbientService.play(getContext(),kind,call.getInt("volume",35));call.resolve();}
        catch(RuntimeException e){call.reject("Background audio could not start");}
    }
    @PluginMethod public void stopAmbient(PluginCall call){AmbientService.stop(getContext());call.resolve();}
    @PluginMethod public void startPomodoro(PluginCall call){try{PomodoroClock.start(getContext(),call.getInt("focus",25),call.getInt("rest",5),call.getInt("cycles",4));call.resolve(status());}catch(Exception e){call.reject(e.getMessage());}}
    @PluginMethod public void stopPomodoro(PluginCall call){PomodoroClock.stop(getContext());call.resolve(status());}
    @PluginMethod public void acknowledgePomodoro(PluginCall call){PomodoroClock.acknowledge(getContext(),call.getString("scope",""),call.getArray("ids",new JSArray()));call.resolve();}
    @PluginMethod public void pomodoroHistory(PluginCall call){JSObject o=new JSObject();o.put("rows",StudyAgenda.matches(getContext(),call.getString("scope",""))?PomodoroClock.history(getContext()):new JSArray());call.resolve(o);}
    @PluginMethod public void materialYou(PluginCall call){StudyReminder.prefs(getContext()).edit().putBoolean("materialYou",call.getBoolean("enabled",false)).apply();changed(getContext());call.resolve(status());}
    @PluginMethod public void crashDiagnostics(PluginCall call){JSObject o=new JSObject();o.put("text",DeviceFiles.crash(getContext()));call.resolve(o);}
    @PluginMethod public void saveBackup(PluginCall call){Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,call.getString("name","studyos-backup.json"));startActivityForResult(call,i,"backupResult");}
    @com.getcapacitor.annotation.ActivityCallback private void backupResult(PluginCall call,androidx.activity.result.ActivityResult result){if(call==null)return;if(result.getResultCode()!=android.app.Activity.RESULT_OK||result.getData()==null){call.reject("Backup cancelled");return;}new Thread(()->{try{DeviceFiles.export(getContext(),result.getData().getData(),call.getString("text",""));call.resolve();}catch(Exception e){call.reject("Could not save backup");}}).start();}
    @PluginMethod public void verifyUpdate(PluginCall call){Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("application/vnd.android.package-archive").addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(call,i,"updateResult");}
    @com.getcapacitor.annotation.ActivityCallback private void updateResult(PluginCall call,androidx.activity.result.ActivityResult result){
        if(call==null)return;
        if(result.getResultCode()!=android.app.Activity.RESULT_OK||result.getData()==null){call.reject("Update selection cancelled");return;}
        new Thread(()->{try{
            android.content.pm.PackageInfo info=DeviceFiles.verify(getContext(),result.getData().getData());
            getActivity().runOnUiThread(()->new android.app.AlertDialog.Builder(getActivity()).setTitle("Verified StudyOS update")
                .setMessage("Version "+info.versionName+" matches this installation’s signing certificate. Use Android’s standard installer for the original APK. StudyOS does not install packages.")
                .setPositiveButton("OK",(d,w)->call.resolve()).setOnCancelListener(d->call.resolve()).show());
        }catch(Exception e){call.reject(e.getMessage());}}).start();
    }
    @PluginMethod public void listAttachments(PluginCall call){JSObject o=new JSObject();o.put("rows",NoteAttachments.list(getContext(),call.getString("scope",""),call.getString("note","")));call.resolve(o);}
    @PluginMethod public void importAttachment(PluginCall call){Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/pdf","image/*"});startActivityForResult(call,i,"attachmentResult");}
    @com.getcapacitor.annotation.ActivityCallback private void attachmentResult(PluginCall call,androidx.activity.result.ActivityResult result){if(call==null)return;if(result.getResultCode()!=android.app.Activity.RESULT_OK||result.getData()==null){call.reject("Import cancelled");return;}new Thread(()->{try{JSObject o=new JSObject();o.put("rows",NoteAttachments.add(getContext(),call.getString("scope",""),call.getString("note",""),result.getData().getData()));call.resolve(o);}catch(Exception e){call.reject(e.getMessage());}}).start();}
    @PluginMethod public void openAttachment(PluginCall call){try{NoteAttachments.open(getActivity(),call.getString("scope",""),call.getString("note",""),call.getString("id",""));call.resolve();}catch(Exception e){call.reject("No app could open this attachment.");}}
    @PluginMethod public void removeAttachment(PluginCall call){JSObject o=new JSObject();o.put("rows",NoteAttachments.remove(getContext(),call.getString("scope",""),call.getString("note",""),call.getString("id","")));call.resolve(o);}
    @PluginMethod public void agenda(PluginCall call){StudyAgenda.sync(getContext(),call.getString("scope",""),call.getArray("tasks",new JSArray()),call.getArray("exams"),call.getInt("streak",-1),call.getInt("minutes",0));call.resolve();}
    @PluginMethod public void flashcardOverview(PluginCall call){StudyAgenda.cards(getContext(),call.getString("scope",""),call.getInt("due",0),call.getLong("nextDue",0L));call.resolve();}
    @PluginMethod public void agendaActions(PluginCall call){JSObject r=new JSObject();r.put("ids",StudyAgenda.matches(getContext(),call.getString("scope",""))?StudyAgenda.array(getContext(),"actions"):new JSArray());call.resolve(r);}
    @PluginMethod public void acknowledgeTask(PluginCall call){StudyAgenda.ack(getContext(),call.getString("scope",""),call.getString("id",""));call.resolve();}
    @PluginMethod public void agendaReminders(PluginCall call){StudyAgenda.prefs(getContext()).edit().putBoolean("reminders",call.getBoolean("enabled",true)).apply();StudyAgenda.schedule(getContext());call.resolve(status());}
    @PluginMethod public void overview(PluginCall call){StudyOverviewWidget.updateCounts(getContext(),call.getString("scope",""),call.getInt("pending",0),call.getInt("completed",0));call.resolve();}
    @PluginMethod public void addTile(PluginCall call){
        if(Build.VERSION.SDK_INT<33){call.reject("Add StudyOS Focus in Quick Settings edit mode");return;}
        getActivity().runOnUiThread(()->{
            try {StatusBarManager manager=getContext().getSystemService(StatusBarManager.class);
                manager.requestAddTileService(new ComponentName(getContext(),FocusTile.class),"StudyOS Focus",Icon.createWithResource(getContext(),R.drawable.ic_focus_notification),getActivity().getMainExecutor(),code->{JSObject r=new JSObject();r.put("result",code);call.resolve(r);});
            }catch(RuntimeException e){call.reject("Open Quick Settings edit mode to add StudyOS Focus");}
        });
    }
}
