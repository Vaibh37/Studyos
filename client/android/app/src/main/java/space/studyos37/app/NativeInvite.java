package space.studyos37.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.regex.Pattern;

/** Send only canonical StudyOS invitation links through the Android system. */
@CapacitorPlugin(name = "StudyOSInvite")
public class NativeInvite extends Plugin {
    private static final Pattern INVITE = Pattern.compile(
        "https://studyos37\\.space/app/(?:groups\\?invite=[A-F0-9]{8}|study-rooms\\?room=(?:public%3A(?:quiet|library|cloud|night)|group%3A[a-f0-9]{24}))"
    );

    static boolean validInvite(String url) {
        return url != null && INVITE.matcher(url).matches();
    }

    @PluginMethod
    public void copy(PluginCall call) {
        String url = call.getString("url");
        if (!validInvite(url)) {
            call.reject("Invalid StudyOS invitation");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null) {
                    call.reject("Clipboard unavailable");
                    return;
                }
                clipboard.setPrimaryClip(ClipData.newPlainText("StudyOS invitation", url));
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Could not copy invitation");
            }
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        String url = call.getString("url");
        if (!validInvite(url)) {
            call.reject("Invalid StudyOS invitation");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_TEXT, url);
                getActivity().startActivity(Intent.createChooser(intent, "Share StudyOS invitation"));
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Could not share invitation");
            }
        });
    }
}
