package ru.isdarkline.mysticego;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.webkit.WebSettings;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import java.security.MessageDigest;
import java.util.Locale;

/** Explicitly opted-in first-party WebView transport; no JS bridge or credential export. */
final class PasskeyWebView {
    private PasskeyWebView() {}
    static boolean approved(String configured,String actual,String packageName) {
        return "ru.isdarkline.mysticego".equals(packageName)&&configured!=null&&
            configured.matches("[A-F0-9]{64}")&&configured.equals(actual);
    }
    static boolean configure(Context context,WebSettings settings) {
        if(BuildConfig.PASSKEY_CERT_SHA256.isEmpty())return false;
        try {
            PackageManager pm=context.getPackageManager();
            Signature[] signatures;
            if(Build.VERSION.SDK_INT>=28){
                var info=pm.getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES).signingInfo;
                if(info==null||info.hasMultipleSigners())return false;
                signatures=info.getApkContentsSigners();
            }else signatures=pm.getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNATURES).signatures;
            if(signatures==null||signatures.length!=1)return false;
            byte[] digest=MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray());
            StringBuilder hex=new StringBuilder(64);
            for(byte b:digest)hex.append(String.format(Locale.ROOT,"%02X",b&255));
            if(!approved(BuildConfig.PASSKEY_CERT_SHA256,hex.toString(),context.getPackageName())||
                !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION))return false;
            WebSettingsCompat.setWebAuthenticationSupport(settings,WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);
            return WebSettingsCompat.getWebAuthenticationSupport(settings)==WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP;
        }catch(Exception|LinkageError unavailable){
            // Older WebViews/providers remain usable with existing authentication.
            return false;
        }
    }
}
