package space.studyos37.app;

/** Pure timing rules shared by Android notifications, widgets and their tests. */
final class FocusClock {
    static final int MAX_SECONDS = 720 * 60;
    private FocusClock() {}

    static int remaining(long deadline, long now) {
        if (deadline <= now) return 0;
        return (int) Math.min(MAX_SECONDS, Math.ceil((deadline - now) / 1000.0));
    }

    static long resumeDeadline(int seconds, long now) {
        return now + Math.max(0, Math.min(MAX_SECONDS, seconds)) * 1000L;
    }

    static String format(int seconds) {
        int value = Math.max(0, Math.min(MAX_SECONDS, seconds));
        return value >= 3600
            ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", value / 3600, value / 60 % 60, value % 60)
            : String.format(java.util.Locale.ROOT, "%02d:%02d", value / 60, value % 60);
    }
}
