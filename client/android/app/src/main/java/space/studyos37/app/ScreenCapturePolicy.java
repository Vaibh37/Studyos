package space.studyos37.app;

final class ScreenCapturePolicy {
    private ScreenCapturePolicy() {}

    static boolean blockCapture(boolean protection, boolean appLock, boolean resumed, boolean locked) {
        return protection || (appLock && (!resumed || locked));
    }

    static boolean hideRecents(boolean protection, boolean appLock) {
        return protection || appLock;
    }
}
