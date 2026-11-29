package space.studyos37.app;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.core.content.FileProvider;
import org.json.*;
import java.io.*;
import java.util.UUID;
final class NoteAttachments {
    static android.content.SharedPreferences prefs(Context c){return c.getSharedPreferences("studyos_note_attachments",0);}
    static String key(String scope,String note){return scope+"|"+note;}
    static JSONArray list(Context c,String scope,String note){if(!StudyAgenda.matches(c,scope)||note.isEmpty())return new JSONArray();try{return new JSONArray(prefs(c).getString(key(scope,note),"[]"));}catch(Exception e){return new JSONArray();}}
    static JSONArray add(Context c,String scope,String note,Uri uri)throws Exception{
        if(!StudyAgenda.matches(c,scope)||note.isEmpty()||note.startsWith("offline-"))throw new IOException("Save and sync this note first.");
        String type=c.getContentResolver().getType(uri);if(type==null||!(type.equals("application/pdf")||type.startsWith("image/")))throw new IOException("Select a PDF or image.");
        JSONArray rows=list(c,scope,note);if(rows.length()>=10)throw new IOException("Attach up to 10 files to a note.");
        String title="Attachment";try(Cursor cur=c.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){if(cur!=null&&cur.moveToFirst())title=cur.getString(0);}
        if(title==null)title="Attachment";title=title.substring(0,Math.min(160,title.length()));
        String id=UUID.randomUUID().toString();File folder=new File(c.getFilesDir(),"note-attachments");folder.mkdirs();File dest=new File(folder,id);long count=0;
        try(InputStream in=c.getContentResolver().openInputStream(uri);OutputStream out=new FileOutputStream(dest)){if(in==null)throw new IOException("Cannot open attachment");byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){count+=n;if(count>10*1024*1024)throw new IOException("File exceeds 10 MB");out.write(buf,0,n);}}catch(Exception e){dest.delete();throw e;}
        if(!StudyAgenda.matches(c,scope)){dest.delete();throw new IOException("Account changed");}
        JSONObject row=new JSONObject();row.put("id",id);row.put("name",title);row.put("type",type);row.put("size",count);rows.put(row);
        if(!prefs(c).edit().putString(key(scope,note),rows.toString()).commit()){dest.delete();throw new IOException("Cannot save attachment");}return rows;
    }
    static JSONObject find(Context c,String scope,String note,String id){JSONArray a=list(c,scope,note);for(int i=0;i<a.length();i++){JSONObject row=a.optJSONObject(i);if(row!=null&&id.equals(row.optString("id")))return row;}return null;}
    static void open(Context c,String scope,String note,String id)throws Exception{JSONObject row=find(c,scope,note,id);if(row==null)throw new IOException("File not found");File file=new File(new File(c.getFilesDir(),"note-attachments"),id);Uri uri=FileProvider.getUriForFile(c,c.getPackageName()+".fileprovider",file);Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,row.getString("type")).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_ACTIVITY_NEW_TASK);c.startActivity(intent);}
    static JSONArray remove(Context c,String scope,String note,String id){JSONArray a=list(c,scope,note),out=new JSONArray();for(int i=0;i<a.length();i++){JSONObject row=a.optJSONObject(i);if(row!=null){if(id.equals(row.optString("id")))new File(new File(c.getFilesDir(),"note-attachments"),id).delete();else out.put(row);}}if(StudyAgenda.matches(c,scope))prefs(c).edit().putString(key(scope,note),out.toString()).apply();return out;}
}
