package ru.isdarkline.mysticego;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.*;
import android.net.wifi.*;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebMessage;
import android.webkit.WebView;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

/** Foreground-only opt-in observation. This is not a trusted proximity attestation. */
final class RiftWifi {
    private final Context context;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private final java.util.function.Supplier<WebView> view;
    private boolean running;
    RiftWifi(Context context,java.util.function.Supplier<WebView> view){this.context=context;this.view=view;}
    void start(){stop();running=true;tick.run();}
    void stop(){running=false;timer.removeCallbacks(tick);}
    private final Runnable tick=new Runnable(){public void run(){
        if(!running)return;
        WebView w=view.get();
        if(w!=null&&MobileRoutes.trustedPage(w.getUrl())){
            String hash=observe();
            if(hash!=null)w.postWebMessage(new WebMessage("mysticego-rift-v1:"+hash),Uri.parse(MobileRoutes.ORIGIN));
        }
        if(running)timer.postDelayed(this,20000);
    }};
    private String observe(){
        if(Build.VERSION.SDK_INT<31||context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED)return null;
        try{
            ConnectivityManager cm=context.getSystemService(ConnectivityManager.class);
            Network n=cm==null?null:cm.getActiveNetwork();
            NetworkCapabilities c=n==null?null:cm.getNetworkCapabilities(n);
            if(c==null||!c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)||!c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))return null;
            WifiManager wm=context.getApplicationContext().getSystemService(WifiManager.class);
            WifiInfo info=wm==null?null:wm.getConnectionInfo();
            if(info==null)return null;
            int security=info.getCurrentSecurityType();
            if(security!=WifiInfo.SECURITY_TYPE_OPEN&&security!=WifiInfo.SECURITY_TYPE_OWE)return null;
            String bssid=info.getBSSID();
            if(bssid==null||!bssid.matches("(?i)[0-9a-f]{2}(:[0-9a-f]{2}){5}")||bssid.equals("02:00:00:00:00:00")||bssid.equals("00:00:00:00:00:00"))return null;
            byte[] bytes=MessageDigest.getInstance("SHA-256").digest(("mysticego-rift-ap-v1:"+bssid.toLowerCase(Locale.ROOT)).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex=new StringBuilder();for(byte b:bytes)hex.append(String.format(Locale.ROOT,"%02x",b&255));return hex.toString();
        }catch(Exception ignored){return null;}
    }
}
