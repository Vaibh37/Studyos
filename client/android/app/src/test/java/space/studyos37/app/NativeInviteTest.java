package space.studyos37.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class NativeInviteTest {
    @Test public void acceptsOnlyCanonicalInviteLinks() {
        assertTrue(NativeInvite.validInvite("https://studyos37.space/app/groups?invite=A1B2C3D4"));
        assertTrue(NativeInvite.validInvite("https://studyos37.space/app/study-rooms?room=public%3Aquiet"));
        assertTrue(NativeInvite.validInvite("https://studyos37.space/app/study-rooms?room=group%3A507f1f77bcf86cd799439011"));
        assertFalse(NativeInvite.validInvite("https://localhost/app/groups?invite=A1B2C3D4"));
        assertFalse(NativeInvite.validInvite("https://studyos37.space.evil.test/app/groups?invite=A1B2C3D4"));
        assertFalse(NativeInvite.validInvite("https://studyos37.space/app/groups?invite=A1B2C3D4&extra=1"));
        assertFalse(NativeInvite.validInvite("https://studyos37.space/app/groups?invite=A1B2C3D4\n"));
        assertFalse(NativeInvite.validInvite(null));
    }
}
