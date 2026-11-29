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
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "StudyOSFocus", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class NativeFocus extends Plugin {
    private static WeakReference<NativeFocus> active = new WeakReference<>(null);
    private volatile String routeRequested = "";
    private volatile String sharedText="";

    @Override public void load() {
        active = new WeakReference<>(this);
        consumeIntent(getActivity().getIntent());
    }
    @Override protected void handleOnNewIntent(Intent intent) { consumeIntent(intent); }
    @Override protected void handleOnDestroy() {
        if (active.get() == this) active.clear();
    }
    private void consumeIntent(Intent intent) {
        if(intent!=null&&Intent.ACTION_SEND.equals(intent.getAction())&&"text/plain".equals(intent.getType())){
            CharSequence text=intent.getCharSequenceExtra(Intent.EXTRA_TEXT);if(text!=null){sharedText=text.toString().substring(0,Math.min(text.length(),16000));routeRequested="notes";intent.setAction(null);intent.removeExtra(Intent.EXTRA_TEXT);notifyListeners("openFocus",new JSObject());}return;
        }
        if(intent!=null&&intent.getAction()!=null&&intent.getAction().startsWith("space.studyos37.app.ROUTE_")){
            String route=intent.getAction().substring("space.studyos37.app.ROUTE_".length());if(java.util.Arrays.asList("notes","tasks","focus","flashcards","progress","calendar","notes?quick=1","tasks?quick=1").contains(route)){routeRequested=route;sharedText="";intent.setAction(null);notifyListeners("openFocus",new JSObject());}return;
        }
        if (intent != null && (NativeFocusState.OPEN.equals(intent.getAction()) || StudyOverviewWidget.OPEN.equals(intent.getAction()))) {
            routeRequested = StudyOverviewWidget.OPEN.equals(intent.getAction()) ? "dashboard" : "focus";
            intent.setAction(null);
            notifyListeners("openFocus", new JSObject());
        }
    }
    static void changed(Context context) {
        NativeFocus plugin = active.get();
        if (plugin != null) plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("changed", new JSObject()));
    }
    private static JSObject permissions(Context c) {
        JSObject result = new JSObject();
        result.put("exactAllowed", NativeFocusState.exactAllowed(c));
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        result.put("notificationsAllowed", manager != null && manager.areNotificationsEnabled());
        return result;
    }
    private static JSObject response(Context c, JSONObject state) {
        JSObject result = permissions(c);
        result.put("state", NativeFocusState.isActive(state) ? state : JSONObject.NULL);
        return result;
    }
    // Device permission status is available regardless of sign-in.
    @PluginMethod public void getPermissionStatus(PluginCall call) {
        call.resolve(permissions(getContext()));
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
    @PluginMethod public void acknowledgePersonal(PluginCall call){NativeFocusState.acknowledgePersonal(getContext(),call.getString("scope",""),call.getString("runId",""));call.resolve();}
    @PluginMethod public void takeOpenRequest(PluginCall call) {
        JSObject result = new JSObject();
        result.put("open", !routeRequested.isEmpty());
        result.put("route", routeRequested);result.put("sharedText",sharedText);sharedText="";
        routeRequested = "";
        call.resolve(result);
    }
    @PluginMethod public void enableNotifications(PluginCall call) {
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        if (manager != null && manager.areNotificationsEnabled()) {
            notificationPermission(call);
        } else if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.DENIED &&
            getPermissionState("notifications") != PermissionState.GRANTED) {
            getActivity().runOnUiThread(() -> {
                try { requestPermissionForAlias("notifications", call, "notificationPermission"); }
                catch (RuntimeException unavailable) { call.reject("Notification permission unavailable"); }
            });
        } else {
            try {
                Intent settings = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
                launchPermissionSettings(call, settings, "Notification settings unavailable");
            } catch (RuntimeException unavailable) { call.reject("Notification settings unavailable"); }
        }
    }
    private void launchPermissionSettings(PluginCall call, Intent intent, String error) {
        getActivity().runOnUiThread(() -> {
            try { startActivityForResult(call, intent, "permissionSettingsResult"); }
            catch (RuntimeException unavailable) { call.reject(error); }
        });
    }
    @PermissionCallback private void notificationPermission(PluginCall call) {
        finishPermissionRequest(call);
    }
    @ActivityCallback private void permissionSettingsResult(PluginCall call, ActivityResult result) {
        finishPermissionRequest(call);
    }
    private void finishPermissionRequest(PluginCall call) {
        NativeFocusState.refresh(getContext());
        StudyReminder.schedule(getContext());
        if (call != null) call.resolve(permissions(getContext()));
    }
    @PluginMethod public void openAppPermissionSettings(PluginCall call) {
        try {
            launchPermissionSettings(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())), "App settings unavailable");
        } catch (RuntimeException unavailable) { call.reject("App settings unavailable"); }
    }
    @PluginMethod public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31 && !NativeFocusState.exactAllowed(getContext())) {
            try {
                launchPermissionSettings(call, new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:" + getContext().getPackageName())), "Alarm settings unavailable");
                return;
            } catch (RuntimeException unavailable) { call.reject("Alarm settings unavailable"); return; }
        }
        finishPermissionRequest(call);
    }
}
