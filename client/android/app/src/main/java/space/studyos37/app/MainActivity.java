package space.studyos37.app;

import android.app.KeyguardManager;
import android.content.*;
import android.graphics.Color;
import android.hardware.biometrics.BiometricPrompt;
import android.os.*;
import android.view.*;
import android.widget.*;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import java.util.function.Consumer;

public class MainActivity extends BridgeActivity {
    private static final int CONFIRM = 3790;
    private LinearLayout cover;
    private Consumer<Boolean> authentication;
    private boolean immersive;
    private boolean locked;
    private boolean keyboardVisible;
    private boolean resumed;
    private boolean lockCoverPresented;
    private int captureGeneration;
    boolean lockEnabled() { return StudyReminder.prefs(this).getBoolean("lock", false); }
    boolean screenshotProtectionEnabled() {
        return StudyReminder.prefs(this).getBoolean("screenshotProtection",lockEnabled());
    }
    boolean changeScreenshotProtection(boolean enabled) {
        if (!StudyReminder.prefs(this).edit().putBoolean("screenshotProtection",enabled).commit()) return false;
        updateCapturePolicy();
        return true;
    }
    private void updateCapturePolicy() {
        boolean protection=screenshotProtectionEnabled(), appLock=lockEnabled();
        if (ScreenCapturePolicy.blockCapture(protection,appLock,resumed,locked,lockCoverPresented))
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT>=33)
            setRecentsScreenshotEnabled(!ScreenCapturePolicy.hideRecents(protection,appLock));
    }
    // Do not clear FLAG_SECURE until the opaque lock cover has actually been submitted
    // for rendering. The WebView remains hidden throughout authentication.
    private void prepareLockScreenCapture() {
        if (Build.VERSION.SDK_INT<29 || !resumed || !locked || cover==null || lockCoverPresented) return;
        final View current=cover;
        final int generation=++captureGeneration;
        current.post(()->{
            if (generation!=captureGeneration || !resumed || !locked || cover!=current || !current.isHardwareAccelerated()) return;
            current.getViewTreeObserver().registerFrameCommitCallback(()->runOnUiThread(()->{
                if (generation!=captureGeneration || !resumed || !locked || cover!=current) return;
                lockCoverPresented=true;
                updateCapturePolicy();
            }));
            current.invalidate();
        });
    }
    boolean lockAvailable() { KeyguardManager km=getSystemService(KeyguardManager.class); return km!=null && km.isDeviceSecure(); }
    @Override public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(NativeInvite.class);
        registerPlugin(NativeFocus.class);
        registerPlugin(NativeExperience.class);
        try {
            Class<? extends Plugin> reauth = Class.forName("space.studyos37.app.NativeReauth").asSubclass(Plugin.class);
            registerPlugin(reauth);
        } catch (ClassNotFoundException ignored) {}
        // Preserve existing users’ privacy setting once, then keep it independent of App Lock.
        if (!StudyReminder.prefs(this).contains("screenshotProtection"))
            StudyReminder.prefs(this).edit().putBoolean("screenshotProtection",lockEnabled()).apply();
        updateCapturePolicy();
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
            getBridge().getWebView().setVerticalScrollBarEnabled(false);
            getBridge().getWebView().setHorizontalScrollBarEnabled(false);

        }
        if (lockEnabled()) showLock();
        getWindow().getDecorView().getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            WindowInsetsCompat insets=ViewCompat.getRootWindowInsets(getWindow().getDecorView());
            boolean visible=insets!=null&&insets.isVisible(WindowInsetsCompat.Type.ime());
            if(visible!=keyboardVisible){keyboardVisible=visible;NativeExperience.keyboardChanged(this,visible);}
        });
        StudyReminder.schedule(this);
        DeviceFiles.installCrashHandler(this);
        PomodoroClock.tick(this);
        StudyAgenda.schedule(this);
    }
    void immersive(boolean enabled) {
        immersive=enabled;
        WindowInsetsControllerCompat controller=WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView());
        if(enabled && !locked) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
    }
    private void showLock() {
        if (locked) return;
        locked=true;
        lockCoverPresented=false;
        updateCapturePolicy();
        boolean previous=immersive; immersive(false); immersive=previous;
        if (getBridge()!=null && getBridge().getWebView()!=null) {
            getBridge().getWebView().setVisibility(View.INVISIBLE);
            getBridge().getWebView().setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        }
        cover=new LinearLayout(this); cover.setOrientation(LinearLayout.VERTICAL); cover.setGravity(Gravity.CENTER);
        cover.setBackgroundColor(Color.rgb(13,13,13)); cover.setClickable(true); cover.setFocusable(true);
        int padding=(int)(24*getResources().getDisplayMetrics().density); cover.setPadding(padding,padding,padding,padding);
        TextView title=new TextView(this);title.setText("StudyOS locked");title.setTextSize(26);title.setTextColor(Color.WHITE);title.setGravity(Gravity.CENTER);
        TextView subtitle=new TextView(this);subtitle.setText("Unlock with your device security to continue.");subtitle.setTextColor(Color.LTGRAY);subtitle.setTextSize(15);subtitle.setGravity(Gravity.CENTER);subtitle.setPadding(0,padding/2,0,padding);
        Button unlock=new Button(this);unlock.setText("Unlock StudyOS");unlock.setAllCaps(false);
        unlock.setOnClickListener(v -> authenticate(ok -> { if(ok) hideLock(); }));
        cover.addView(title);cover.addView(subtitle);cover.addView(unlock);
        if(!lockAvailable()){
            subtitle.setText("Set up your device screen lock, then return to unlock StudyOS.");
            Button security=new Button(this);security.setText("Device security settings");security.setAllCaps(false);
            security.setOnClickListener(v->{try{startActivity(new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS));}catch(RuntimeException ignored){}});
            cover.addView(security);
        }
        addContentView(cover,new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
        cover.requestFocus();
        prepareLockScreenCapture();
    }
    private void hideLock() {
        captureGeneration++;
        lockCoverPresented=false;
        if (cover!=null) { ((ViewGroup)cover.getParent()).removeView(cover);cover=null; }
        locked=false;
        if(getBridge()!=null && getBridge().getWebView()!=null) {
            getBridge().getWebView().setVisibility(View.VISIBLE);
            getBridge().getWebView().setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        }
        immersive(immersive);
        updateCapturePolicy();
    }
    @Override public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        NativeExperience.memoryPressure(this);
    }
    @Override public void onResume(){super.onResume();resumed=true;updateCapturePolicy();prepareLockScreenCapture();FocusBlockService.appVisible(this,true);NativeFocusState.refresh(this);PomodoroClock.tick(this);StudyAgenda.schedule(this);}
    @Override public void onPause(){resumed=false;captureGeneration++;lockCoverPresented=false;updateCapturePolicy();FocusBlockService.appVisible(this,false);super.onPause();}
    @Override public void onStop() {
        if (lockEnabled() && authentication==null) showLock();
        super.onStop();
    }
    void changeLock(boolean enable, Consumer<Boolean> result) {
        if (enable==lockEnabled()) { result.accept(true);return; }
        authenticate(ok -> {
            if(ok) {
                StudyReminder.prefs(this).edit().putBoolean("lock",enable).commit();
                if(!enable) hideLock();
                else updateCapturePolicy();
            }
            result.accept(ok);
        });
    }
    private void finishAuth(boolean ok) {
        Consumer<Boolean> callback=authentication;authentication=null;
        if(callback!=null)callback.accept(ok);
    }
    private void authenticate(Consumer<Boolean> result) {
        if(authentication!=null || !lockAvailable()){result.accept(false);return;}
        authentication=result;
        if(Build.VERSION.SDK_INT>=30) {
            try {
                new BiometricPrompt.Builder(this).setTitle("StudyOS security")
                    .setSubtitle("Verify your identity")
                    .setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK |
                        android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .build().authenticate(new CancellationSignal(),getMainExecutor(),new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r){finishAuth(true);}
                        @Override public void onAuthenticationError(int code,CharSequence text){finishAuth(false);}
                    });
                return;
            } catch(RuntimeException ignored) {}
        }
        try {
            Intent credential=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("StudyOS security","Verify your device credential");
            if(credential==null){finishAuth(false);return;}
            startActivityForResult(credential,CONFIRM);
        } catch(RuntimeException ignored){finishAuth(false);}
    }
    @Override public void onActivityResult(int request,int result,Intent data) {
        if(request==CONFIRM){finishAuth(result==RESULT_OK);return;}
        super.onActivityResult(request,result,data);
    }
}
