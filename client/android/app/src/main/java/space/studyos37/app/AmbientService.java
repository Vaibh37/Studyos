package space.studyos37.app;

import android.app.*;
import android.content.*;
import android.media.*;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import androidx.core.app.NotificationCompat;
import java.io.*;
import java.util.Random;

/** Original synthesized, seamless ambient loops played by Android, not WebView. */
public class AmbientService extends Service {
    private static final String START = "space.studyos37.app.AMBIENT_START", STOP = "space.studyos37.app.AMBIENT_STOP";
    private static final String CHANNEL = "studyos_ambient";
    private static final int ID = 3753;
    static volatile boolean playing = false;
    static volatile String kind = "rain";
    static volatile int volume = 35;
    private MediaPlayer player;
    private MediaSession session;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private HandlerThread thread;
    private Handler worker;
    private volatile boolean closed;
    private boolean focusHeld;
    private final AudioManager.OnAudioFocusChangeListener focusListener = change -> {
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) stopSelf();
        else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK && worker != null)
            worker.post(() -> { if (player != null) player.setVolume(volume / 1000f, volume / 1000f); });
        else if (change == AudioManager.AUDIOFOCUS_GAIN && worker != null)
            worker.post(() -> { if (player != null) player.setVolume(volume / 100f * .65f, volume / 100f * .65f); });
    };
    static boolean valid(String kind) { return "rain".equals(kind)||"ocean".equals(kind)||"brown".equals(kind)||"fan".equals(kind); }
    static void play(Context c, String kind, int volume) {
        Intent i = new Intent(c, AmbientService.class).setAction(START).putExtra("kind",kind).putExtra("volume",volume);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }
    static void stop(Context c) { c.stopService(new Intent(c, AmbientService.class)); }
    @Override public android.os.IBinder onBind(Intent i) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        thread = new HandlerThread("StudyOS ambient"); thread.start(); worker = new Handler(thread.getLooper());
        audio = getSystemService(AudioManager.class);
        session = new MediaSession(this,"StudyOS ambient");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPause() { stopSelf(); }
            @Override public void onStop() { stopSelf(); }
        });
        session.setActive(true);
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL,"Ambient audio",NotificationManager.IMPORTANCE_LOW));
    }
    private Notification notification() {
        PendingIntent stop = PendingIntent.getService(this,3754,new Intent(this,AmbientService.class).setAction(STOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        String title = "ocean".equals(kind) ? "Ocean waves" : "brown".equals(kind) ? "Brown noise" : "fan".equals(kind) ? "Soft fan" : "Rain";
        // MediaStyle uses the platform session so the system can expose playback controls.
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_focus_notification).setContentTitle("StudyOS · "+title)
            .setContentText("Background ambient audio").setContentIntent(NativeFocusState.open(this))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0))
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause,"Stop",stop).build())
            .setOngoing(true).setVisibility(Notification.VISIBILITY_PRIVATE).build();
    }
    private Notification legacyNotification() {
        PendingIntent stop = PendingIntent.getService(this,3754,new Intent(this,AmbientService.class).setAction(STOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_focus_notification)
            .setContentTitle("StudyOS ambient audio").setContentText(kind).setContentIntent(NativeFocusState.open(this))
            .addAction(android.R.drawable.ic_media_pause,"Stop",stop).setOngoing(true).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null || STOP.equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        String selected = intent.getStringExtra("kind");
        if (!valid(selected)) { stopSelf(); return START_NOT_STICKY; }
        String old = kind; kind = selected; volume = Math.max(0,Math.min(100,intent.getIntExtra("volume",35)));
        Notification notice = Build.VERSION.SDK_INT >= 26 ? notification() : legacyNotification();
        startForeground(ID,notice);
        if (!focusHeld) { focusHeld=requestFocus(); if(!focusHeld) { stopSelf(); return START_NOT_STICKY; } }
        session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_STOP)
            .setState(PlaybackState.STATE_PLAYING,0,1f).build());
        worker.post(() -> {
            if (closed) return;
            try {
                if (player == null || !old.equals(selected)) {
                    releasePlayer();
                    File loop = new File(getCacheDir(),"ambient-v2-"+selected+".wav");
                    if (!loop.isFile() || loop.length()<100) generate(loop,selected);
                    if (closed) return;
                    player = new MediaPlayer();
                    player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
                    player.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);
                    player.setDataSource(loop.getAbsolutePath()); player.setLooping(true); player.prepare();
                    player.setOnErrorListener((mp,what,extra)->{ stopSelf(); return true; });
                    if(closed){releasePlayer();return;}
                    player.setVolume(volume/100f*.65f,volume/100f*.65f);
                    player.start();
                }
                player.setVolume(volume/100f*.65f,volume/100f*.65f);
                playing = true; NativeExperience.changed(this);
            } catch (Exception ex) { stopSelf(); }
        });
        return START_NOT_STICKY;
    }
    private boolean requestFocus() {
        if (audio == null) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setOnAudioFocusChangeListener(focusListener).build();
            return audio.requestAudioFocus(focus)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return audio.requestAudioFocus(focusListener,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }
    private void releasePlayer() {
        if (player != null) { try { player.release(); } catch (RuntimeException ignored) {} player = null; }
    }
    @Override public void onDestroy() {
        closed=true; playing=false;
        if (audio != null) {
            if (Build.VERSION.SDK_INT>=26 && focus!=null) audio.abandonAudioFocusRequest(focus);
            else audio.abandonAudioFocus(focusListener);
        }
        if (session!=null) { session.setActive(false); session.release(); }
        if (worker!=null) worker.post(() -> { releasePlayer(); thread.quitSafely(); });
        stopForeground(true); NativeExperience.changed(this); super.onDestroy();
    }
    private static void le16(DataOutputStream out,int n)throws IOException { out.writeByte(n);out.writeByte(n>>8); }
    private static void le32(DataOutputStream out,int n)throws IOException { le16(out,n);le16(out,n>>16); }
    private static void generate(File file,String selected)throws IOException {
        int rate=22050,length=rate*("ocean".equals(selected)?12:8),fade=rate/4;
        float[] samples=new float[length+fade]; Random r=new Random(3737L+selected.hashCode());
        double soft=0,deep=0,prev=0;
        for(int i=0;i<samples.length;i++){
            double white=r.nextDouble()*2-1,t=(double)i/rate;
            soft=.85*soft+.15*white;deep=.993*deep+.007*white;
            double value="brown".equals(selected)?deep*7:"fan".equals(selected)?soft*.7+deep*1.3+Math.sin(2*Math.PI*59*t)*.025:
                "ocean".equals(selected)?(soft*.75+deep*2.2)*(.38+.62*Math.pow(.5+.5*Math.sin(2*Math.PI*t/6),2)):soft*.8+(white-prev)*.09;
            samples[i]=(float)Math.max(-1,Math.min(1,value));prev=white;
        }
        for(int i=0;i<fade;i++){float a=(float)i/fade;samples[i]=samples[length+i]*(1-a)+samples[i]*a;}
        File temp=new File(file.getAbsolutePath()+".tmp");
        try(DataOutputStream out=new DataOutputStream(new BufferedOutputStream(new FileOutputStream(temp)))) {
            out.writeBytes("RIFF");le32(out,36+length*2);out.writeBytes("WAVEfmt ");le32(out,16);le16(out,1);le16(out,1);
            le32(out,rate);le32(out,rate*2);le16(out,2);le16(out,16);out.writeBytes("data");le32(out,length*2);
            for(int i=0;i<length;i++)le16(out,(int)(samples[i]*32767*.85));
        }
        if(!temp.renameTo(file))throw new IOException("Could not complete ambient loop");
    }
}
