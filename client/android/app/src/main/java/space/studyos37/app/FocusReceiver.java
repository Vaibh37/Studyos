package space.studyos37.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Private pending-intent entry point; no background WebView or network requests. */
public class FocusReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (NativeFocusState.PAUSE.equals(action) || NativeFocusState.RESUME.equals(action)) {
            if (NativeFocusState.control(context, intent)) NativeFocus.changed(context);
        } else if (NativeFocusState.ALARM.equals(action) ||
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) {
            NativeFocusState.refresh(context);
            NativeFocus.changed(context);
        }
    }
}
