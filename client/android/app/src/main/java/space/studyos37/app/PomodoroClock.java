package space.studyos37.app;
import android.app.*;
import android.content.*;
import androidx.core.app.NotificationCompat;
import org.json.*;
import java.util.*;
final class PomodoroClock {
    static final String ALARM="space.studyos37.app.POMODORO_ALARM", STOP="space.studyos37.app.POMODORO_STOP";
    static android.content.SharedPreferences prefs(Context c){return c.getSharedPreferences("studyos_pomodoro_v3",0);}
    static boolean active(Context c){return !NativeFocusState.scope(c).isEmpty()&&NativeFocusState.scope(c).equals(prefs(c).getString("owner",""))&&prefs(c).getLong("deadline",0)>0;}
    static boolean focusing(Context c){return active(c)&&"focus".equals(prefs(c).getString("stage",""))&&prefs(c).getLong("deadline",0)>System.currentTimeMillis();}
    static String run(Context c){return prefs(c).getString("run","");}
    static JSONObject status(Context c){JSONObject o=new JSONObject();try{boolean a=active(c);o.put("active",a);o.put("stage",a?prefs(c).getString("stage","focus"):"idle");o.put("deadline",a?prefs(c).getLong("deadline",0):0);o.put("left",a?prefs(c).getInt("left",0):0);}catch(Exception e){}return o;}
    static void start(Context c,int focus,int rest,int cycles){
        if(active(c)||NativeFocusState.isActive(NativeFocusState.read(c))||NativeFocusState.scope(c).isEmpty()||focus<1||focus>120||rest<1||rest>60||cycles<1||cycles>8)throw new IllegalStateException("Choose valid durations and finish any existing Focus timer.");
        long now=System.currentTimeMillis();prefs(c).edit().putString("owner",NativeFocusState.scope(c)).putString("run","cycle-"+UUID.randomUUID()).putString("stage","focus").putInt("focus",focus).putInt("rest",rest).putInt("left",cycles).putLong("start",now).putLong("deadline",now+focus*60000L).commit();refresh(c);
    }
    static void stop(Context c){prefs(c).edit().remove("deadline").remove("stage").commit();refresh(c);}
    static void clear(Context c){prefs(c).edit().remove("owner").remove("run").remove("stage").remove("deadline").remove("start").commit();refresh(c);}
    static String historyKey(Context c){return "history:"+NativeFocusState.scope(c);}
    static JSONArray history(Context c){try{return new JSONArray(prefs(c).getString(historyKey(c),"[]"));}catch(Exception e){return new JSONArray();}}
    static void acknowledge(Context c,String scope,JSONArray ids){if(!StudyAgenda.matches(c,scope))return;Set<String> ack=new HashSet<>();for(int i=0;i<ids.length();i++)ack.add(ids.optString(i));JSONArray keep=new JSONArray(),rows=history(c);for(int i=0;i<rows.length();i++){JSONObject row=rows.optJSONObject(i);if(row!=null&&!ack.contains(row.optString("_id")))keep.put(row);}prefs(c).edit().putString(historyKey(c),keep.toString()).commit();}
    static void record(Context c,long start,long end){try{JSONArray h=history(c);while(h.length()>=100)h.remove(0);JSONObject o=new JSONObject();o.put("_id","personal-"+UUID.randomUUID());o.put("runId",o.getString("_id"));o.put("subjectName","Pomodoro");o.put("plannedMinutes",prefs(c).getInt("focus",25));o.put("durationSeconds",(end-start)/1000);o.put("startedAt",start);o.put("endedAt",end);o.put("personal",true);o.put("verified",false);h.put(o);prefs(c).edit().putString(historyKey(c),h.toString()).commit();}catch(Exception ignored){}}
    static void tick(Context c){
        if(active(c)){long now=System.currentTimeMillis(),deadline=prefs(c).getLong("deadline",0);if(now>=deadline){
            if("focus".equals(prefs(c).getString("stage","focus"))){
                record(c,prefs(c).getLong("start",deadline),deadline);int left=prefs(c).getInt("left",1)-1;
                if(left<=0){stop(c);NativeExperience.changed(c);return;}
                prefs(c).edit().putString("stage","break").putInt("left",left).putLong("deadline",now+prefs(c).getInt("rest",5)*60000L).commit();
            }else prefs(c).edit().putString("stage","focus").putLong("start",now).putLong("deadline",now+prefs(c).getInt("focus",25)*60000L).commit();
        }}refresh(c);NativeExperience.changed(c);
    }
    static void refresh(Context c){
        AlarmManager am=c.getSystemService(AlarmManager.class);NotificationManager nm=c.getSystemService(NotificationManager.class);
        PendingIntent pi=PendingIntent.getBroadcast(c,3800,new Intent(c,FocusReceiver.class).setAction(ALARM),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);am.cancel(pi);
        if(!active(c)){nm.cancel(3800);StrictFocus.refresh(c);return;}
        long end=prefs(c).getLong("deadline",0);try{if(NativeFocusState.exactAllowed(c))am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,end,pi);else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,end,pi);}catch(SecurityException e){am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,end,pi);}
        if(nm.areNotificationsEnabled()){if(android.os.Build.VERSION.SDK_INT>=26)nm.createNotificationChannel(new NotificationChannel("studyos_pomodoro","Pomodoro cycles",NotificationManager.IMPORTANCE_LOW));
            PendingIntent stop=PendingIntent.getBroadcast(c,3801,new Intent(c,FocusReceiver.class).setAction(STOP).putExtra("run",run(c)),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            nm.notify(3800,new NotificationCompat.Builder(c,"studyos_pomodoro").setSmallIcon(R.drawable.ic_focus_notification).setContentTitle(focusing(c)?"Pomodoro focus":"Pomodoro break").setContentText(prefs(c).getInt("left",0)+" focus intervals remaining").setWhen(end).setUsesChronometer(true).setChronometerCountDown(true).setOnlyAlertOnce(true).setOngoing(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setContentIntent(NativeFocusState.open(c)).addAction(0,"Stop cycles",stop).build());}
        StrictFocus.refresh(c);
    }
}
