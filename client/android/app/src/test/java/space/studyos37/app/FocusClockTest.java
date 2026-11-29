package space.studyos37.app;
import static org.junit.Assert.*;
import org.junit.Test;

public class FocusClockTest {
    @Test public void deadlineRoundupAndExpiry() {
        assertEquals(2, FocusClock.remaining(2501L, 1000L));
        assertEquals(1, FocusClock.remaining(1001L, 1000L));
        assertEquals(0, FocusClock.remaining(1000L, 1000L));
        assertEquals(0, FocusClock.remaining(900L, 1000L));
    }
    @Test public void pausedDurationResumesWithoutCountingBreak() {
        int left = FocusClock.remaining(1500000L, 400000L);
        assertEquals(1100, left);
        long deadline = FocusClock.resumeDeadline(left, 700000L);
        assertEquals(1800000L, deadline);
        assertEquals(left, FocusClock.remaining(deadline, 700000L));
    }
    @Test public void boundsAndLongDurationFormatting() {
        assertEquals(FocusClock.MAX_SECONDS, FocusClock.remaining(Long.MAX_VALUE, 0L));
        assertEquals(1000L, FocusClock.resumeDeadline(-1, 1000L));
        assertEquals("00:00", FocusClock.format(0));
        assertEquals("25:00", FocusClock.format(1500));
        assertEquals("12:00:00", FocusClock.format(FocusClock.MAX_SECONDS));
    }
}
