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
        s.put("haptics",StudyReminder.prefs(c).getBoolean("haptics",true));
        s.put("ambientPlaying",AmbientService.playing);s.put("ambientKind",AmbientService.kind);s.put("ambientVolume",AmbientService.volume);
        return s;
    }
    @PluginMethod public void getStatus(PluginCall call){call.resolve(status());}
    @PluginMethod public void reminder(PluginCall call){
        try { StudyReminder.configure(getContext(),call.getBoolean("enabled",false),call.getInt("minute",1140));StudyOverviewWidget.refresh(getContext());call.resolve(status()); }
        catch(RuntimeException ex){call.reject("Could not schedule reminder");}
    }
    @PluginMethod public void changeLock(PluginCall call){
        getActivity().runOnUiThread(()->activity().changeLock(call.getBoolean("enabled",false),ok->{if(ok)call.resolve(status());else call.reject("Device verification was cancelled or unavailable");}));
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
