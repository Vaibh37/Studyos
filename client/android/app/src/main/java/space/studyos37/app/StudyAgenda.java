package space.studyos37.app;
import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import org.json.*;
import java.util.*;

final class StudyAgenda {
    static final String ALARM="space.studyos37.app.AGENDA_ALARM", COMPLETE="space.studyos37.app.TASK_COMPLETE", SNOOZE="space.studyos37.app.TASK_SNOOZE";
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("studyos_agenda_v3",0);}
    static boolean matches(Context c,String scope){return !scope.isEmpty()&&scope.equals(NativeFocusState.scope(c));}
    static JSONArray array(Context c,String key){try{return new JSONArray(prefs(c).getString(key,"[]"));}catch(Exception e){return new JSONArray();}}
    static JSONObject item(Context c,String id){JSONArray a=array(c,"items");for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&id.equals(o.optString("id")))return o;}return null;}
    static void clear(Context c){NotificationManager nm=c.getSystemService(NotificationManager.class);for(android.service.notification.StatusBarNotification n:nm.getActiveNotifications())if(n.getTag()!=null&&n.getTag().startsWith("agenda:"))nm.cancel(n.getTag(),n.getId());boolean reminders=prefs(c).getBoolean("reminders",true);prefs(c).edit().clear().putBoolean("reminders",reminders).commit();schedule(c);AgendaWidgets.refresh(c);}
    static void sync(Context c,String scope,JSONArray tasks,JSONArray exams,int streak,int minutes){
        if(!matches(c,scope))return;
        JSONArray a=new JSONArray();for(int i=0;i<Math.min(tasks.length(),100);i++){JSONObject o=tasks.optJSONObject(i);if(o!=null)a.put(o);}
        if(exams!=null){for(int i=0;i<Math.min(exams.length(),30);i++){JSONObject o=exams.optJSONObject(i);if(o!=null)a.put(o);}}
        else{JSONArray old=array(c,"items");for(int i=0;i<old.length();i++){JSONObject o=old.optJSONObject(i);if(o!=null&&"exam".equals(o.optString("kind")))a.put(o);}}
        SharedPreferences.Editor e=prefs(c).edit().putString("items",a.toString()).putString("owner",scope);if(streak>=0)e.putInt("streak",streak).putInt("minutes",minutes);e.apply();schedule(c);AgendaWidgets.refresh(c);
    }
    static void cards(Context c,String scope,int due,long next){if(!matches(c,scope))return;prefs(c).edit().putString("owner",scope).putInt("due",Math.max(0,due)).putLong("cardDue",next).apply();schedule(c);AgendaWidgets.refresh(c);}
    static PendingIntent open(Context c,String route){return PendingIntent.getActivity(c,900+route.hashCode(),new Intent(c,MainActivity.class).setAction("space.studyos37.app.ROUTE_"+route).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);}
    static PendingIntent action(Context c,String type,String id){return PendingIntent.getBroadcast(c,0,new Intent(c,FocusReceiver.class).setAction(type).setData(Uri.parse("studyos-action://"+type.substring(type.lastIndexOf('.')+1)+"/"+Uri.encode(id))).putExtra("scope",NativeFocusState.scope(c)).putExtra("id",id),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);}
    private static long time(Context c,JSONObject o){String id=o.optString("id");long date=o.optLong("at");return prefs(c).getLong("snooze:"+id,date);}
    static void schedule(Context c){
        AlarmManager am=c.getSystemService(AlarmManager.class);if(am==null)return;
        PendingIntent pi=PendingIntent.getBroadcast(c,3780,new Intent(c,FocusReceiver.class).setAction(ALARM),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);am.cancel(pi);
        if(!matches(c,prefs(c).getString("owner",""))||!prefs(c).getBoolean("reminders",true)||!c.getSystemService(NotificationManager.class).areNotificationsEnabled())return;
        long next=Long.MAX_VALUE,now=System.currentTimeMillis();JSONArray rows=array(c,"items");
        for(int i=0;i<rows.length();i++){JSONObject o=rows.optJSONObject(i);if(o==null)continue;long t=time(c,o);if(t>0&&t>prefs(c).getLong("sent:"+o.optString("id"),0)&&t>=now-24*3600000L)next=Math.min(next,Math.max(now+1000,t));}
        long card=prefs(c).getInt("due",0)>0?now+1000:prefs(c).getLong("cardDue",0);
        if(card>0&&prefs(c).getLong("cardSent",0)<now-24*3600000L)next=Math.min(next,Math.max(now+1000,card));
        if(next==Long.MAX_VALUE)return;
        try{if(NativeFocusState.exactAllowed(c))am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,pi);else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,pi);}catch(SecurityException e){am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,pi);}
    }
    static void fire(Context c){
        if(!matches(c,prefs(c).getString("owner",""))||!prefs(c).getBoolean("reminders",true)||!c.getSystemService(NotificationManager.class).areNotificationsEnabled())return;
        NotificationManager nm=c.getSystemService(NotificationManager.class);if(nm==null||!nm.areNotificationsEnabled())return;
        if(Build.VERSION.SDK_INT>=26)nm.createNotificationChannel(new NotificationChannel("studyos_agenda","Task, exam and flashcard alerts",NotificationManager.IMPORTANCE_DEFAULT));
        JSONArray rows=array(c,"items");long now=System.currentTimeMillis();
        for(int i=0;i<rows.length();i++){JSONObject o=rows.optJSONObject(i);if(o==null)continue;String id=o.optString("id");long at=time(c,o);if(at<=0||at>now||at<now-24*3600000L||at<=prefs(c).getLong("sent:"+id,0))continue;
            boolean exam="exam".equals(o.optString("kind"));NotificationCompat.Builder b=new NotificationCompat.Builder(c,"studyos_agenda").setSmallIcon(R.drawable.ic_focus_notification).setContentTitle(exam?"Exam reminder":"Task due").setContentText(o.optString("title","StudyOS")).setContentIntent(open(c,exam?"calendar":"tasks")).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true);
            if(!exam)b.addAction(0,"Complete",action(c,COMPLETE,id)).addAction(0,"Snooze 10 min",action(c,SNOOZE,id));
            try{nm.notify("agenda:"+id,3780,b.build());prefs(c).edit().putLong("sent:"+id,at).apply();}catch(SecurityException ignored){}
        }
        long card=prefs(c).getLong("cardDue",0);
        if((prefs(c).getInt("due",0)>0||(card>0&&card<=now))&&prefs(c).getLong("cardSent",0)<now-24*3600000L){
            nm.notify("agenda:cards",3780,new NotificationCompat.Builder(c,"studyos_agenda").setSmallIcon(R.drawable.ic_focus_notification).setContentTitle("Flashcards ready for review").setContentText("Keep your spaced repetition streak going.").setContentIntent(open(c,"flashcards")).setAutoCancel(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build());prefs(c).edit().putLong("cardSent",now).apply();
        }schedule(c);
    }
    static void command(Context c,Intent intent){
        String scope=intent.getStringExtra("scope"),id=intent.getStringExtra("id");if(scope==null||id==null||!matches(c,scope)||item(c,id)==null)return;
        if(SNOOZE.equals(intent.getAction())){prefs(c).edit().putLong("snooze:"+id,System.currentTimeMillis()+600000L).apply();schedule(c);}
        else{JSONArray q=array(c,"actions");boolean found=false;for(int i=0;i<q.length();i++)if(id.equals(q.optString(i)))found=true;if(!found)q.put(id);prefs(c).edit().putString("actions",q.toString()).commit();NativeExperience.changed(c);AgendaWidgets.refresh(c);}
        c.getSystemService(NotificationManager.class).cancel("agenda:"+id,3780);
    }
    static void ack(Context c,String scope,String id){if(!matches(c,scope))return;JSONArray q=array(c,"actions"),out=new JSONArray(),rows=array(c,"items"),left=new JSONArray();for(int i=0;i<q.length();i++)if(!id.equals(q.optString(i)))out.put(q.optString(i));for(int i=0;i<rows.length();i++){JSONObject o=rows.optJSONObject(i);if(o!=null&&!id.equals(o.optString("id")))left.put(o);}prefs(c).edit().putString("actions",out.toString()).putString("items",left.toString()).apply();AgendaWidgets.refresh(c);schedule(c);}
    static String summary(Context c){int count=0;JSONArray a=array(c,"items");for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&"task".equals(o.optString("kind")))count++;}return count+" open tasks · "+prefs(c).getInt("due",0)+" flashcards due";}
}
