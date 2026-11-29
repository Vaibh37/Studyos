package space.studyos37.app;
import java.util.Calendar;

/** Next wall-clock reminder, including local timezone and DST changes. */
final class ReminderClock {
    static long next(int minute,long now) {
        if(minute<0||minute>=1440)throw new IllegalArgumentException("Invalid time");
        Calendar date=Calendar.getInstance();date.setTimeInMillis(now);
        date.set(Calendar.HOUR_OF_DAY,minute/60);date.set(Calendar.MINUTE,minute%60);
        date.set(Calendar.SECOND,0);date.set(Calendar.MILLISECOND,0);
        if(date.getTimeInMillis()<=now)date.add(Calendar.DAY_OF_YEAR,1);
        return date.getTimeInMillis();
    }
}
