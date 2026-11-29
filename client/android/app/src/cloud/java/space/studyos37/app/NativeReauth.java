package space.studyos37.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.EmailAuthProvider;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;

@CapacitorPlugin(name = "StudyOSNativeReauth")
public class NativeReauth extends Plugin {
    @PluginMethod
    public void reauthenticate(PluginCall call) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user == null || !user.getUid().equals(call.getString("uid"))) {
            call.reject("Please sign in again.");
            return;
        }
        try {
            AuthCredential credential;
            String provider = call.getString("provider");
            if ("password".equals(provider)) {
                String password = call.getString("password");
                if (password == null || password.isEmpty() || user.getEmail() == null) {
                    call.reject("Enter your password.");
                    return;
                }
                credential = EmailAuthProvider.getCredential(user.getEmail(), password);
            } else if ("google".equals(provider)) {
                credential = GoogleAuthProvider.getCredential(call.getString("idToken"), call.getString("accessToken"));
            } else {
                call.reject("Unsupported sign-in method.");
                return;
            }
            // Unlike a new sign-in, reauthenticate cannot switch the account.
            user.reauthenticate(credential).addOnCompleteListener(task -> {
                FirebaseUser current = FirebaseAuth.getInstance().getCurrentUser();
                if (!task.isSuccessful() || current == null || !current.getUid().equals(user.getUid())) {
                    call.reject("Could not verify this account. Please try again.");
                    return;
                }
                call.resolve();
            });
        } catch (Exception error) {
            call.reject("Could not verify this account. Please try again.");
        }
    }
}
