package space.studyos37.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        try {
            // The guest APK never includes Firebase or the reauth plugin.
            Class<? extends Plugin> reauth = Class.forName("space.studyos37.app.NativeReauth").asSubclass(Plugin.class);
            registerPlugin(reauth);
        } catch (ClassNotFoundException ignored) { /* Guest-only build. */ }
        super.onCreate(savedInstanceState);
    }
}
