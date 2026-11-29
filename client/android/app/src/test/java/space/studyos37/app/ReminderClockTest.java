package space.studyos37.app;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Calendar;
import java.util.TimeZone;
public class ReminderClockTest {
    private long at(int day,int hour,int minute) {
        Calendar c=Calendar.getInstance();c.clear();c.set(2026,Calendar.NOVEMBER,day,hour,minute,0);return c.getTimeInMillis();
    }
    @Test public void sameDayOrTomorrow() {
        TimeZone previous=TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Kolkata"));
            assertEquals(at(29,19,0),ReminderClock.next(19*60,at(29,18,59)));
            assertEquals(at(30,19,0),ReminderClock.next(19*60,at(29,19,0)));
            assertEquals(at(30,7,30),ReminderClock.next(7*60+30,at(29,23,59)));
        } finally { TimeZone.setDefault(previous); }
    }
    @Test(expected=IllegalArgumentException.class) public void invalidTime(){ReminderClock.next(1440,0);}
}
