package space.studyos37.app;

import android.os.Bundle;
import android.view.View;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeInvite.class);
        registerPlugin(NativeFocus.class);
        try {
            // The guest APK never includes Firebase or the reauth plugin.
            Class<? extends Plugin> reauth = Class.forName("space.studyos37.app.NativeReauth").asSubclass(Plugin.class);
            registerPlugin(reauth);
        } catch (ClassNotFoundException ignored) { /* Guest-only build. */ }
        super.onCreate(savedInstanceState);
        // The web viewport is a fixed native workspace with its own content
        // scroller. Do not draw Android WebView scrollbars or edge overscroll.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
            getBridge().getWebView().setVerticalScrollBarEnabled(false);
            getBridge().getWebView().setHorizontalScrollBarEnabled(false);
        }
    }
}
