package space.studyos37.app;

import java.util.Set;

/** Pure policy; no device history or external app content. */
final class FocusProtectionPolicy {
    static boolean blocked(String mode,String pkg,Set<String> selected,Set<String> essential,Set<String> launchable) {
        if(pkg==null||pkg.isEmpty()||essential.contains(pkg)||!launchable.contains(pkg))return false;
        if("selective".equals(mode))return selected.contains(pkg);
        return "strict".equals(mode)&&!selected.contains(pkg);
    }
    /** Keep only a current foreground candidate. Discard it on a later pause. */
    static final class Foreground {
        String pkg="";
        long latest;
        void reset(long at) {pkg="";latest=at;}
        void accept(String name,long at,boolean resume) {
            if(name==null||at<latest)return;
            if(resume){pkg=name;latest=at;}
            else if(name.equals(pkg)){pkg="";latest=at;}
        }
    }
}
