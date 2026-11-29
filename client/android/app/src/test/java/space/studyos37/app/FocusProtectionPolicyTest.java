package space.studyos37.app;
import org.junit.Test;
import java.util.*;
import static org.junit.Assert.*;
public class FocusProtectionPolicyTest {
    static Set<String> set(String... values){return new HashSet<>(Arrays.asList(values));}
    @Test public void strictBlocksAllLaunchableAppsUnlessAllowed(){
        Set<String> essential=set("launcher","settings","dialer","studyos"), launchable=set("social","phone.games","launcher","settings","dialer","studyos");
        assertTrue(FocusProtectionPolicy.blocked("strict","social",set(),essential,launchable));
        assertTrue(FocusProtectionPolicy.blocked("strict","phone.games",set(),essential,launchable));
        assertFalse(FocusProtectionPolicy.blocked("strict","social",set("social"),essential,launchable));
        for(String pkg:essential)assertFalse(FocusProtectionPolicy.blocked("strict",pkg,set(),essential,launchable));
        assertFalse(FocusProtectionPolicy.blocked("strict","system.unknown",set(),essential,launchable));
    }
    @Test public void selectiveBlocksOnlySelectedApps(){
        assertTrue(FocusProtectionPolicy.blocked("selective","social",set("social"),set(),set("social","notes")));
        assertFalse(FocusProtectionPolicy.blocked("selective","notes",set("social"),set(),set("social","notes")));
        assertFalse(FocusProtectionPolicy.blocked("normal","social",set("social"),set(),set("social")));
    }
    @Test public void activityChangeDoesNotForgetForegroundApp(){
        FocusProtectionPolicy.Foreground f=new FocusProtectionPolicy.Foreground();
        f.reset(100);f.accept("social","OldActivity",110,true);f.accept("social","NewActivity",130,true);
        f.accept("social","OldActivity",135,false);assertEquals("social",f.pkg);
        f.accept("social","NewActivity",150,false);assertEquals("",f.pkg);
    }
    @Test public void explicitlySelectedAppStillBlocksWithoutLauncherClassification(){
        assertTrue(FocusProtectionPolicy.blocked("selective","social",set("social"),set(),set()));
        assertFalse(FocusProtectionPolicy.blocked("selective","settings",set("settings"),set("settings"),set()));
    }
    @Test public void foregroundClearsOnPauseAndIgnoresStaleEvents(){
        FocusProtectionPolicy.Foreground f=new FocusProtectionPolicy.Foreground();
        f.reset(100);f.accept("social",99,true);assertEquals("",f.pkg);
        f.accept("launcher",110,true);f.accept("social",130,true);f.accept("launcher",135,false);assertEquals("social",f.pkg);
        f.accept("social",150,false);assertEquals("",f.pkg);
        f.accept("social",130,true);assertEquals("",f.pkg);
        f.accept("settings",160,true);assertEquals("settings",f.pkg);
    }
}
