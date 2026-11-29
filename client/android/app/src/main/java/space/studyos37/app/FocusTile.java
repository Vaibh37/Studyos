package space.studyos37.app;

import android.app.PendingIntent;
import android.content.*;
import android.os.Build;
import android.service.quicksettings.*;
import org.json.JSONObject;

/** Idle opens the actual Focus UI. Active runs reuse the safe existing controls. */
public class FocusTile extends TileService {
    static void refresh(Context c) {
        try { TileService.requestListeningState(c, new ComponentName(c, FocusTile.class)); } catch (RuntimeException ignored) {}
    }
    @Override public void onStartListening() { update(); }
    private void update() {
        Tile tile = getQsTile(); if (tile == null) return;
        JSONObject s = NativeFocusState.read(this);
        boolean active = NativeFocusState.isActive(s) && NativeFocusState.remaining(s) > 0 && s.optBoolean("controllable", true);
        boolean running = active && "running".equals(s.optString("status"));
        tile.setState(running ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel(running ? "Pause Focus" : active ? "Resume Focus" : "StudyOS Focus");
        if (Build.VERSION.SDK_INT >= 29) tile.setSubtitle(active ? FocusClock.format(NativeFocusState.remaining(s)) : "Start personal focus");
        tile.updateTile();
    }
    @Override public void onClick() {
        if (isLocked()) { unlockAndRun(this::performClick); return; }
        performClick();
    }
    private void performClick() {
        JSONObject s = NativeFocusState.read(this);
        if (NativeFocusState.isActive(s) && NativeFocusState.remaining(s) > 0 && s.optBoolean("controllable", true)) {
            String action = "running".equals(s.optString("status")) ? NativeFocusState.PAUSE : NativeFocusState.RESUME;
            Intent command = new Intent(this, FocusReceiver.class).setAction(action)
                .putExtra("scope", NativeFocusState.scope(this)).putExtra("runId", s.optString("runId"));
            if (NativeFocusState.control(this, command)) NativeFocus.changed(this);
            update(); return;
        }
        if(NativeFocusState.startPersonal(this)){update();return;}
        Intent intent = new Intent(this, MainActivity.class).setAction(NativeFocusState.OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 3751, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        else startActivityAndCollapse(intent);
    }
}
