package space.studyos37.app;
import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.graphics.Color;
import android.os.*;
import android.view.*;
import android.view.accessibility.AccessibilityEvent;
import android.widget.*;
import java.lang.ref.WeakReference;

/** Only observes foreground package changes; no content, typing, or network access. */
public class FocusBlockService extends AccessibilityService {
    private static WeakReference<FocusBlockService> instance=new WeakReference<>(null);
    private final Handler handler=new Handler(Looper.getMainLooper());
    private View overlay; private String foreground="";
    private final Runnable tick=()->evaluate();
    static void refresh(){FocusBlockService s=instance.get();if(s!=null)s.handler.post(s::evaluate);}
    @Override protected void onServiceConnected(){instance=new WeakReference<>(this);}
    @Override public void onAccessibilityEvent(AccessibilityEvent e){
        if(e.getEventType()!=AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED||e.getPackageName()==null)return;
        String pkg=e.getPackageName().toString();
        if(overlay!=null&&pkg.equals(getPackageName())&&(e.getClassName()==null||!e.getClassName().toString().contains("MainActivity")))return;
        foreground=pkg;evaluate();
    }
    private void evaluate(){
        handler.removeCallbacks(tick);
        if(!StrictFocus.blocked(this,foreground)){hide();return;}
        if(overlay==null)show();
        handler.postDelayed(tick,1000);
    }
    private void hide(){if(overlay!=null){try{getSystemService(WindowManager.class).removeView(overlay);}catch(RuntimeException ignored){}overlay=null;}}
    private void show(){
        LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setGravity(Gravity.CENTER);box.setPadding(40,40,40,40);box.setBackgroundColor(Color.rgb(13,20,30));
        TextView title=new TextView(this);title.setText("Focus session active");title.setTextColor(Color.WHITE);title.setTextSize(26);box.addView(title);
        TextView body=new TextView(this);body.setText("This app is blocked during your study session. You can always leave Focus in an emergency.");body.setTextColor(Color.LTGRAY);body.setPadding(0,24,0,24);box.addView(body);
        Button back=new Button(this);back.setText("Return to StudyOS");back.setOnClickListener(v->{hide();startActivity(new Intent(this,MainActivity.class).setAction(NativeFocusState.OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP));});box.addView(back);
        Button exit=new Button(this);exit.setText("Emergency exit · release blocking");exit.setOnClickListener(v->{StrictFocus.emergency(this);hide();});box.addView(exit);
        WindowManager.LayoutParams lp=new WindowManager.LayoutParams(-1,-1,WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,android.graphics.PixelFormat.OPAQUE);
        try{getSystemService(WindowManager.class).addView(box,lp);overlay=box;}catch(RuntimeException ignored){}
    }
    @Override public void onInterrupt(){hide();}
    @Override public void onDestroy(){handler.removeCallbacksAndMessages(null);hide();instance.clear();super.onDestroy();}
}
