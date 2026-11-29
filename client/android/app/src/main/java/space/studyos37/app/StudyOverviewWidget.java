package space.studyos37.app;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.widget.RemoteViews;

public class StudyOverviewWidget extends AppWidgetProvider {
    static final String OPEN = "space.studyos37.app.OPEN_DASHBOARD";
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("studyos_v2_overview", Context.MODE_PRIVATE); }
    static void clear(Context c) { prefs(c).edit().clear().apply(); refresh(c); }
    static void updateCounts(Context c, String owner, int pending, int completed) {
        if (owner.isEmpty() || !owner.equals(NativeFocusState.scope(c))) return;
        prefs(c).edit().putString("owner",owner).putInt("pending",Math.max(0,pending)).putInt("completed",Math.max(0,completed)).apply(); refresh(c);
    }
    static void refresh(Context c) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        int[] ids = manager.getAppWidgetIds(new ComponentName(c, StudyOverviewWidget.class));
        SharedPreferences p = prefs(c);
        boolean known = !NativeFocusState.scope(c).isEmpty() && NativeFocusState.scope(c).equals(p.getString("owner",""));
        Intent open = new Intent(c, MainActivity.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent target = PendingIntent.getActivity(c, 3752, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        for (int id : ids) {
            RemoteViews view = new RemoteViews(c.getPackageName(), R.layout.study_overview_widget);
            view.setTextViewText(R.id.overview_pending, known ? p.getInt("pending",0)+" open  •  "+p.getInt("completed",0)+" done" : "Open StudyOS to sync tasks");
            view.setTextViewText(R.id.overview_reminder, StudyReminder.enabled(c) ? String.format(java.util.Locale.getDefault(),"Daily reminder  %02d:%02d",StudyReminder.minute(c)/60,StudyReminder.minute(c)%60) : "Plan your next session");
            view.setOnClickPendingIntent(R.id.overview_open, target);
            manager.updateAppWidget(id,view);
        }
    }
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids) { refresh(c); }
}
