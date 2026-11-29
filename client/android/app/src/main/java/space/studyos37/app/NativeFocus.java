package space.studyos37.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "StudyOSFocus", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class NativeFocus extends Plugin {
    private static WeakReference<NativeFocus> active = new WeakReference<>(null);
    private volatile boolean openRequested;

    @Override public void load() {
        active = new WeakReference<>(this);
        consumeIntent(getActivity().getIntent());
    }
    @Override protected void handleOnNewIntent(Intent intent) { consumeIntent(intent); }
    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
    }
    private void consumeIntent(Intent intent) {
        if (intent != null && NativeFocusState.OPEN.equals(intent.getAction())) {
            intent.setAction(null);
            openRequested = true;
            notifyListeners("openFocus", new JSObject());
        }
    }
    static void changed(Context context) {
        NativeFocus plugin = active.get();
        if (plugin != null) plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("changed", new JSObject()));
    }
    private static JSObject response(Context c, JSONObject state) {
        JSObject result = new JSObject();
        result.put("state", NativeFocusState.isActive(state) ? state : JSONObject.NULL);
        result.put("exactAllowed", NativeFocusState.exactAllowed(c));
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        result.put("notificationsAllowed", manager != null && manager.areNotificationsEnabled());
        return result;
    }
    @PluginMethod public void setScope(PluginCall call) {
        NativeFocusState.activate(getContext(), call.getString("scope", ""));
        call.resolve();
    }
    @PluginMethod public void getState(PluginCall call) {
        String scope = call.getString("scope", "");
        boolean match = !scope.isEmpty() && scope.equals(NativeFocusState.scope(getContext()));
        if (match) NativeFocusState.refresh(getContext());
        call.resolve(response(getContext(), match ? NativeFocusState.read(getContext()) : new JSONObject()));
    }
    @PluginMethod public void sync(PluginCall call) {
        String scope = call.getString("scope", "");
        JSObject state = call.getObject("state", new JSObject());
        if (NativeFocusState.isActive(state)) {
            long now = System.currentTimeMillis();
            long end = state.optLong("targetEndAt");
            int seconds = state.optInt("remainingSeconds");
            if (state.optString("runId").length() > 200 || state.optLong("revision") < 0 ||
                seconds < 0 || seconds > FocusClock.MAX_SECONDS ||
                ("running".equals(state.optString("status")) && (end <= 0 || end > now + (FocusClock.MAX_SECONDS + 5L) * 1000L))) {
                call.reject("Invalid Focus state");
                return;
            }
        }
        call.resolve(response(getContext(), NativeFocusState.sync(getContext(), scope, state)));
    }
    @PluginMethod public void takeOpenRequest(PluginCall call) {
        JSObject result = new JSObject();
        result.put("open", openRequested);
        openRequested = false;
        call.resolve(result);
    }
    @PluginMethod public void enableNotifications(PluginCall call) {
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        if (manager != null && manager.areNotificationsEnabled()) {
            notificationPermission(call);
        } else if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.DENIED &&
            getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermission");
        } else {
            try {
                Intent settings = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(settings);
                call.resolve();
            } catch (RuntimeException unavailable) { call.reject("Notification settings unavailable"); }
        }
    }
    @PermissionCallback private void notificationPermission(PluginCall call) {
        NativeFocusState.refresh(getContext());
        call.resolve();
    }
    @PluginMethod public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31 && !NativeFocusState.exactAllowed(getContext())) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:" + getContext().getPackageName())));
            } catch (RuntimeException unavailable) { call.reject("Alarm settings unavailable"); return; }
        }
        call.resolve();
    }
}
