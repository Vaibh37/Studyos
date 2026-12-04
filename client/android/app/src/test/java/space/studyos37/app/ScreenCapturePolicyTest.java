package space.studyos37.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class ScreenCapturePolicyTest {
    @Test public void unlockedWorkspaceAllowsCaptureWhenProtectionIsOff() {
        assertFalse(ScreenCapturePolicy.blockCapture(false,false,true,false,false));
        assertFalse(ScreenCapturePolicy.blockCapture(false,true,true,false,false));
    }

    @Test public void explicitProtectionBlocksCaptureWithOrWithoutAppLock() {
        for(boolean appLock : new boolean[]{false,true})
            for(boolean resumed : new boolean[]{false,true})
                for(boolean locked : new boolean[]{false,true})
                    for(boolean coverPresented : new boolean[]{false,true})
                        assertTrue(ScreenCapturePolicy.blockCapture(true,appLock,resumed,locked,coverPresented));
    }

    @Test public void visibleLockScreenAllowsCaptureOnlyAfterOpaqueCoverIsPresented() {
        assertTrue(ScreenCapturePolicy.blockCapture(false,true,true,true,false));
        assertFalse(ScreenCapturePolicy.blockCapture(false,true,true,true,true));
    }

    @Test public void appLockProtectsBackgroundEvenIfCoverWasAlreadyPresented() {
        for(boolean locked : new boolean[]{false,true})
            for(boolean coverPresented : new boolean[]{false,true})
                assertTrue(ScreenCapturePolicy.blockCapture(false,true,false,locked,coverPresented));
        assertFalse(ScreenCapturePolicy.blockCapture(false,false,false,false,false));
    }

    @Test public void recentAppsAreProtectedWhenEitherSettingIsEnabled() {
        assertFalse(ScreenCapturePolicy.hideRecents(false,false));
        assertTrue(ScreenCapturePolicy.hideRecents(true,false));
        assertTrue(ScreenCapturePolicy.hideRecents(false,true));
        assertTrue(ScreenCapturePolicy.hideRecents(true,true));
    }
}
