package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.nfc.NfcAdapter;
import android.os.Build;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

// Local diagnostic only. No Auth tokens, server enrollment, WebView bridge or NFC UID login.
public final class DarkIdentityActivity extends Activity {
    private static final int CHECK=851;
    private static final String PREFIX="mysticego.darkidentity.diagnostic.";
    private TextView status;
    private Button run;
    private boolean pending;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        ScrollView scroll=new ScrollView(this);
        LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);
        panel.setPadding(pad,pad,pad,pad);panel.setBackgroundColor(Color.rgb(23,19,39));
        if(Build.VERSION.SDK_INT>=30)panel.setOnApplyWindowInsetsListener((v,insets)->{android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout());v.setPadding(pad+safe.left,pad+safe.top,pad+safe.right,pad+safe.bottom);return insets;});
        panel.addView(text("DarkIdentity",26));
        panel.addView(text("Local security diagnostic · preview",16));
        panel.addView(text("Mobile / DarkCard / DarkRing\nNo sign-in or recovery credential is created. NFC compatibility is not established by detecting an adapter.",15));
        NfcAdapter nfc=NfcAdapter.getDefaultAdapter(this);
        panel.addView(text(nfc==null?"NFC: unavailable":nfc.isEnabled()?"NFC: adapter enabled":"NFC: adapter disabled",16));
        KeyguardManager manager=getSystemService(KeyguardManager.class);
        panel.addView(text(manager!=null&&manager.isDeviceSecure()?"Screen lock: configured":"Screen lock: not configured",16));
        status=text("Not tested",16);panel.addView(status);
        run=new Button(this);run.setText("Test protected signature");
        run.setOnClickListener(v->begin());panel.addView(run);
        Button enroll=new Button(this);enroll.setText("Candidate enrollment");enroll.setOnClickListener(v->startActivity(new Intent(this,DarkIdentityCandidateActivity.class)));panel.addView(enroll);
        Button close=new Button(this);close.setText("Back");close.setOnClickListener(v->finish());panel.addView(close);
        scroll.addView(panel);setContentView(scroll);
    }
    private TextView text(String value,int size){TextView view=new TextView(this);view.setText(value);view.setTextSize(size);view.setTextColor(Color.rgb(238,232,247));view.setPadding(0,8,0,12);return view;}
    private void begin(){
        if(pending)return;
        KeyguardManager manager=getSystemService(KeyguardManager.class);
        if(manager==null||!manager.isDeviceSecure()){status.setText("Configure a secure screen lock first.");return;}
        Intent confirm=manager.createConfirmDeviceCredentialIntent("DarkIdentity diagnostic","Confirm a local cryptographic self-test, not account authorization.");
        if(confirm==null){status.setText("Device credential confirmation unavailable.");return;}
        pending=true;run.setEnabled(false);status.setText("Waiting for device confirmation");
        try{startActivityForResult(confirm,CHECK);}catch(RuntimeException e){pending=false;run.setEnabled(true);status.setText("Device confirmation unavailable.");}
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode!=CHECK||!pending)return;
        if(resultCode!=RESULT_OK){pending=false;run.setEnabled(true);status.setText("Cancelled. No key created.");return;}
        status.setText("Testing Android Keystore");
        new Thread(()->{
            String outcome=diagnostic();
            runOnUiThread(()->{if(isFinishing()||isDestroyed())return;pending=false;run.setEnabled(true);status.setText(outcome);});
        },"darkidentity-diagnostic").start();
    }
    private static synchronized String diagnostic(){
        String alias=PREFIX+UUID.randomUUID();KeyStore store=null;
        String result="Keystore self-test failed. No account authority granted.";
        try{
            store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
            // Remove only abandoned diagnostic aliases, never enrolled or other keys.
            java.util.Enumeration<String> aliases=store.aliases();java.util.ArrayList<String> old=new java.util.ArrayList<>();
            while(aliases.hasMoreElements()){String item=aliases.nextElement();if(item.startsWith(PREFIX))old.add(item);}
            for(String item:old)store.deleteEntry(item);
            KeyPairGenerator generator=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
            KeyGenParameterSpec.Builder spec=new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).setUserAuthenticationRequired(true);
            if(Build.VERSION.SDK_INT>=30)spec.setUserAuthenticationParameters(30,KeyProperties.AUTH_DEVICE_CREDENTIAL);
            else spec.setUserAuthenticationValidityDurationSeconds(30);
            generator.initialize(spec.build());KeyPair pair=generator.generateKeyPair();
            KeyInfo info=KeyFactory.getInstance(pair.getPrivate().getAlgorithm(),"AndroidKeyStore").getKeySpec(pair.getPrivate(),KeyInfo.class);
            byte[] payload=("mysticego.darkidentity.local-diagnostic.v1\n"+UUID.randomUUID()).getBytes(StandardCharsets.UTF_8);
            Signature signer=Signature.getInstance("SHA256withECDSA");signer.initSign(pair.getPrivate());signer.update(payload);byte[] signature=signer.sign();
            Signature verifier=Signature.getInstance("SHA256withECDSA");verifier.initVerify(pair.getPublic());verifier.update(payload);
            if(verifier.verify(signature)&&pair.getPrivate().getEncoded()==null)
                result="Signature verified. Private key is non-exportable through the API. Hardware-backed: "+(info.isInsideSecureHardware()?"reported yes":"not confirmed")+". Local result only; no attestation or account enrollment.";
        }catch(Exception ignored){/* fixed message; no private data or stack traces */}
        finally{if(store!=null)try{if(store.containsAlias(alias))store.deleteEntry(alias);}catch(Exception e){result="Diagnostic key cleanup not confirmed. Repeat check to remove the temporary alias.";}}
        return result;
    }
}
