package space.studyos37.app;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.Condition;
import android.service.notification.ZenPolicy;
import org.json.*;
import java.util.*;

final class StrictFocus {
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("studyos_focus_protection",0); }
    static boolean usageAllowed(Context c) {
        try {
            AppOpsManager ops=c.getSystemService(AppOpsManager.class);
            return ops!=null && ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), c.getPackageName())==AppOpsManager.MODE_ALLOWED;
        } catch(RuntimeException denied) { return false; }
    }
    static boolean overlayAllowed(Context c) { return Settings.canDrawOverlays(c); }
    static boolean shouldMonitor(Context c) {
        return enabled(c)&&!"normal".equals(mode(c))&&usageAllowed(c)&&overlayAllowed(c);
    }
    static boolean dndAllowed(Context c) {
        return Build.VERSION.SDK_INT>=29 && c.getSystemService(NotificationManager.class).isNotificationPolicyAccessGranted();
    }
    static boolean ownsConfig(Context c) {
        String scope=NativeFocusState.scope(c);
        return !scope.isEmpty() && scope.equals(prefs(c).getString("owner",""));
    }
    static String mode(Context c) { return ownsConfig(c) ? prefs(c).getString("mode","normal") : "normal"; }
    static boolean autoReturn(Context c) { return ownsConfig(c) && prefs(c).getBoolean("autoReturn","strict".equals(mode(c))); }
    static Set<String> packages(Context c) { return ownsConfig(c)?new HashSet<>(prefs(c).getStringSet("packages",Collections.emptySet())):Collections.emptySet(); }
    static boolean timerRunning(Context c) {
        JSONObject s=NativeFocusState.read(c);
        return ("running".equals(s.optString("status")) && NativeFocusState.remaining(s)>0)||PomodoroClock.focusing(c);
    }
    static boolean enabled(Context c) {
        JSONObject s=NativeFocusState.read(c);
        return !NativeFocusState.scope(c).isEmpty() && NativeFocusState.scope(c).equals(prefs(c).getString("owner","")) &&
            timerRunning(c) &&
            !(PomodoroClock.focusing(c)?PomodoroClock.run(c):s.optString("runId")).equals(prefs(c).getString("bypass",""));
    }
    // Only resolve actual system roles, not broad substring matches (e.g.
    // a distracting app named "phone games"). Package visibility is limited
    // to launchable apps and the essential intents declared in the manifest.
    static Set<String> essentialPackages(Context c) {
        Set<String> essential=new HashSet<>(Arrays.asList(c.getPackageName(),"android","com.android.systemui",
            "com.android.settings","com.android.phone","com.android.server.telecom","com.android.emergency",
            "com.android.permissioncontroller","com.google.android.permissioncontroller","com.android.packageinstaller","com.google.android.packageinstaller"));
        String input=Settings.Secure.getString(c.getContentResolver(),Settings.Secure.DEFAULT_INPUT_METHOD);
        if(input!=null&&input.contains("/"))essential.add(input.substring(0,input.indexOf('/')));
        android.telecom.TelecomManager telecom=c.getSystemService(android.telecom.TelecomManager.class);
        if(telecom!=null)try {essential.add(telecom.getDefaultDialerPackage());essential.add(telecom.getSystemDialerPackage());}catch(RuntimeException ignored){}
        for(String action:new String[]{Intent.ACTION_MAIN,Settings.ACTION_SETTINGS}){
            Intent intent=new Intent(action);
            if(Intent.ACTION_MAIN.equals(action))intent.addCategory(Intent.CATEGORY_HOME);
            for(ResolveInfo r:c.getPackageManager().queryIntentActivities(intent,0))
                if(r.activityInfo!=null)essential.add(r.activityInfo.packageName);
        }
        essential.remove(null);
        return essential;
    }
    static Set<String> launchablePackages(Context c) {
        Set<String> result=new HashSet<>();
        for(ResolveInfo r:c.getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0))
            if(r.activityInfo!=null)result.add(r.activityInfo.packageName);
        return result;
    }
    static boolean blocked(Context c,String pkg,Set<String> essential,Set<String> launchable) {
        return enabled(c) && FocusProtectionPolicy.blocked(mode(c),pkg,packages(c),essential,launchable);
    }
    static void configure(Context c,String mode, Set<String> packages,boolean dnd,int minutes,boolean countdown,boolean autoReturn) {
        if(!Arrays.asList("normal","selective","strict").contains(mode))throw new IllegalArgumentException();
        String owner=NativeFocusState.scope(c);
        if(owner.isEmpty())throw new IllegalStateException("Open your workspace before saving focus protection.");
        prefs(c).edit().putString("owner",owner).putString("mode",mode).putStringSet("packages",packages)
            .putBoolean("dnd",dnd).putBoolean("countdown",countdown).putInt("minutes",Math.max(1,Math.min(120,minutes)))
            .putBoolean("autoReturn",autoReturn).commit();
        NativeFocusState.refresh(c);
        NativeExperience.changed(c);
    }
    static void emergency(Context c) {
        prefs(c).edit().putString("bypass",PomodoroClock.focusing(c)?PomodoroClock.run(c):NativeFocusState.read(c).optString("runId")).commit();
        refresh(c); NativeExperience.changed(c);
    }
    static void refresh(Context c) {
        if(Build.VERSION.SDK_INT>=29) {
            NotificationManager nm=c.getSystemService(NotificationManager.class);
            if(nm!=null&&nm.isNotificationPolicyAccessGranted())try {
                String id=prefs(c).getString("zenRule","");
                boolean on=enabled(c)&&prefs(c).getBoolean("dnd",false);
                Uri uri=Uri.parse("condition://"+c.getPackageName()+"/focus");
                if(on&&(id.isEmpty()||nm.getAutomaticZenRule(id)==null)) {
                    ZenPolicy policy=new ZenPolicy.Builder().allowCalls(ZenPolicy.PEOPLE_TYPE_ANYONE)
                        .allowRepeatCallers(true).allowAlarms(true).allowMessages(ZenPolicy.PEOPLE_TYPE_ANYONE).build();
                    id=nm.addAutomaticZenRule(new AutomaticZenRule("StudyOS Focus",null,new ComponentName(c,MainActivity.class),uri,policy,NotificationManager.INTERRUPTION_FILTER_PRIORITY,true));
                    prefs(c).edit().putString("zenRule",id).commit();
                }
                if(!id.isEmpty()&&on) nm.setAutomaticZenRuleState(id,new Condition(uri,"StudyOS Focus",Condition.STATE_TRUE));
                else if(!id.isEmpty()){
                    nm.removeAutomaticZenRule(id);prefs(c).edit().remove("zenRule").apply();
                }
            } catch(RuntimeException ignored){}
        }
        FocusBlockService.refresh(c);
    }
}
