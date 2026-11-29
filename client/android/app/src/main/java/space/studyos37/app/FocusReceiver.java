package space.studyos37.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Private pending-intent entry point; no background WebView or network requests. */
public class FocusReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if(PomodoroClock.ALARM.equals(action)){PomodoroClock.tick(context);}
        else if(PomodoroClock.STOP.equals(action)){if(PomodoroClock.run(context).equals(intent.getStringExtra("run")))PomodoroClock.stop(context);NativeExperience.changed(context);}
        else if (StudyAgenda.ALARM.equals(action)){StudyAgenda.fire(context);}
        else if(StudyAgenda.COMPLETE.equals(action)||StudyAgenda.SNOOZE.equals(action)){StudyAgenda.command(context,intent);}
        else if (StudyReminder.ACTION.equals(action)) { StudyReminder.fire(context); }
        else if (NativeFocusState.PAUSE.equals(action) || NativeFocusState.RESUME.equals(action)) {
            if (NativeFocusState.control(context, intent)) NativeFocus.changed(context);
        } else if (NativeFocusState.ALARM.equals(action) ||
            Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action) ||
            Intent.ACTION_TIMEZONE_CHANGED.equals(action) ||
            android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) {
            NativeFocusState.refresh(context);
            StudyReminder.schedule(context);
            StudyAgenda.schedule(context);
            PomodoroClock.tick(context);
            StudyOverviewWidget.refresh(context);
            NativeFocus.changed(context);
        }
    }
}
