package com.utexo.wdksplitqualification;
import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.widget.TextView;
import android.content.ClipboardManager;
import android.content.ClipData;
import org.json.JSONObject;
import java.nio.file.Files;
import java.io.File;
public final class MainActivity extends Activity {
 static { System.loadLibrary("harness"); }
 private native int startWorklet(byte[] bundle,String settings);
 TextView text; Handler handler=new Handler(); File receipt;
 @Override public void onCreate(Bundle state){super.onCreate(state);text=new TextView(this);text.setTextSize(18);text.setPadding(32,64,32,32);setContentView(text);
 try{receipt=new File(getFilesDir(),"receipt.json"); JSONObject previous=null;
 if(receipt.exists()){previous=new JSONObject(new String(Files.readAllBytes(receipt.toPath()),"UTF-8"));if(!receipt.delete())throw new Exception("Cannot replace previous receipt");}
 JSONObject settings=new JSONObject(new String(getAssets().open("settings.json").readAllBytes(),"UTF-8"));
 settings.put("nativeSha256",new JSONObject(new String(getAssets().open("native-hashes.json").readAllBytes(),"UTF-8")).getString(android.os.Build.SUPPORTED_ABIS[0]));
 if(previous!=null&&"PASS".equals(previous.optString("result"))){settings.put("restart",true);settings.put("previousReceipt",previous);}
 settings.put("dataDir",getFilesDir().getCanonicalPath()); settings.put("androidNativeLibraryDir",getApplicationInfo().nativeLibraryDir);
 int code=startWorklet(getAssets().open("qualification.bundle").readAllBytes(),settings.toString());if(code!=0)throw new Exception("BareKit start "+code);
 handler.postDelayed(this::poll,500);
 }catch(Exception error){text.setText("FAIL "+error);android.util.Log.e("WDKSplit",error.toString());}}
 void poll(){try{if(receipt.exists()){String value=new String(Files.readAllBytes(receipt.toPath()),"UTF-8");JSONObject json=new JSONObject(value);text.setText("WDK split packages\nRelease acceptance\n\n"+json.optString("phase")+"\n"+json.optString("result")+"\n"+json.optString("target"));
 if(json.has("result")){android.util.Log.i("WDKSplitReceipt",value);text.setText(text.getText()+"\n"+json.optString("error"));return;}}}catch(Exception ignored){}handler.postDelayed(this::poll,500);}
}
