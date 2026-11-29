package space.studyos37.app;
import android.appwidget.*;
import android.content.*;
import android.view.View;
import android.widget.RemoteViews;
import org.json.*;
public class AgendaWidgets extends AppWidgetProvider {
    public static class Tasks extends AgendaWidgets {}
    public static class Progress extends AgendaWidgets {}
    public static class Cards extends AgendaWidgets {}
    static void refresh(Context c){
        AppWidgetManager m=AppWidgetManager.getInstance(c);
        for(Class<?> kind:new Class[]{Tasks.class,Progress.class,Cards.class})for(int id:m.getAppWidgetIds(new ComponentName(c,kind))){
            RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.agenda_widget);
            boolean known=StudyAgenda.matches(c,StudyAgenda.prefs(c).getString("owner",""));
            String title=kind==Tasks.class?"Daily tasks":kind==Progress.class?"Study progress":"Flashcards",route=kind==Tasks.class?"tasks":kind==Progress.class?"progress":"flashcards";
            v.setTextViewText(R.id.agenda_title,title);v.setTextViewText(R.id.agenda_info,"Open StudyOS to sync");v.setViewVisibility(R.id.agenda_action,View.GONE);v.setOnClickPendingIntent(R.id.agenda_open,StudyAgenda.open(c,route));
            if(known&&kind==Tasks.class){JSONArray a=StudyAgenda.array(c,"items");JSONObject task=null;for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o!=null&&"task".equals(o.optString("kind"))){task=o;break;}}
                v.setTextViewText(R.id.agenda_info,task==null?"All caught up":task.optString("title"));if(task!=null){v.setViewVisibility(R.id.agenda_action,View.VISIBLE);boolean pending=false;JSONArray q=StudyAgenda.array(c,"actions");for(int j=0;j<q.length();j++)if(task.optString("id").equals(q.optString(j)))pending=true;v.setTextViewText(R.id.agenda_action,pending?"Queued · open to sync":"Complete task");v.setOnClickPendingIntent(R.id.agenda_action,pending?StudyAgenda.open(c,"tasks"):StudyAgenda.action(c,StudyAgenda.COMPLETE,task.optString("id")));}}
            if(known&&kind==Progress.class)v.setTextViewText(R.id.agenda_info,StudyAgenda.prefs(c).getInt("streak",0)+" day streak · "+StudyAgenda.prefs(c).getInt("minutes",0)+" min today");
            if(known&&kind==Cards.class)v.setTextViewText(R.id.agenda_info,StudyAgenda.prefs(c).getInt("due",0)+" cards due");
            m.updateAppWidget(id,v);
        }
    }
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){refresh(c);}
}
