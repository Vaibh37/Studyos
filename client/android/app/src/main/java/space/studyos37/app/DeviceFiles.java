package space.studyos37.app;
import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
final class DeviceFiles {
    static void installCrashHandler(Context context){
        Context c=context.getApplicationContext();Thread.UncaughtExceptionHandler previous=Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread,error)->{try{String detail=new Date()+" | "+error.getClass().getName()+" | Android "+Build.VERSION.SDK_INT;StackTraceElement[] frames=error.getStackTrace();for(int i=0;i<Math.min(15,frames.length);i++)detail+="\n"+frames[i].getClassName()+"."+frames[i].getMethodName()+":"+frames[i].getLineNumber();c.getSharedPreferences("studyos_diagnostics",0).edit().putString("lastCrash",detail).commit();}catch(Exception ignored){}finally{if(previous!=null)previous.uncaughtException(thread,error);else android.os.Process.killProcess(android.os.Process.myPid());}});
    }
    static String crash(Context c){return c.getSharedPreferences("studyos_diagnostics",0).getString("lastCrash","No recorded native crash.");}
    static void export(Context c,Uri uri,String text)throws IOException{try(OutputStream out=c.getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IOException("Cannot open destination");out.write(text.getBytes(StandardCharsets.UTF_8));}}
    static Set<String> certificates(PackageInfo info)throws Exception{
        android.content.pm.Signature[] signatures=Build.VERSION.SDK_INT>=28?info.signingInfo.getApkContentsSigners():info.signatures;
        Set<String> set=new HashSet<>();for(android.content.pm.Signature s:signatures)set.add(android.util.Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(s.toByteArray()),android.util.Base64.NO_WRAP));return set;
    }
    static long version(PackageInfo info){return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;}
    static PackageInfo verify(Context c,Uri uri)throws Exception{
        File file=new File(c.getCacheDir(),"verified-update.apk");long count=0;
        try(InputStream in=c.getContentResolver().openInputStream(uri);OutputStream out=new FileOutputStream(file)){if(in==null)throw new IOException("Cannot read APK");byte[] b=new byte[16384];int n;while((n=in.read(b))!=-1){count+=n;if(count>100*1024*1024)throw new IOException("APK exceeds 100 MB");out.write(b,0,n);}}
        catch(Exception e){file.delete();throw e;}
        PackageManager pm=c.getPackageManager();int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo installed=pm.getPackageInfo(c.getPackageName(),flags),candidate=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags);
        if(candidate==null||!c.getPackageName().equals(candidate.packageName)||!certificates(installed).equals(certificates(candidate))||version(candidate)<=version(installed)){file.delete();throw new IOException("Not a newer StudyOS APK signed by this installation's key.");}
        return candidate;
    }
    static void install(Activity a){File file=new File(a.getCacheDir(),"verified-update.apk");Uri uri=FileProvider.getUriForFile(a,a.getPackageName()+".fileprovider",file);a.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));}
}
