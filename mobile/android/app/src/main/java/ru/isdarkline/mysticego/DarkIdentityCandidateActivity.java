package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.view.WindowManager;
import android.widget.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

// Explicit offline transfer for an isolated pilot; no access tokens or WebView bridge.
public final class DarkIdentityCandidateActivity extends Activity {
    private static final int CONFIRM=852;
    private EditText owner,realm,challenge;
    private TextView result;
    private Button create,sign,presence,copy,remove;
    private String output="",pendingOwner,pendingRealm,pendingChallenge,pendingOperation;
    private boolean pending;
    private String deliveryId,deliveryTarget;
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        deliveryId=getIntent().getStringExtra("deliveryId");deliveryTarget=getIntent().getStringExtra("deliveryTarget");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll=new ScrollView(this);LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(24*getResources().getDisplayMetrics().density);panel.setPadding(pad,pad,pad,pad);panel.setBackgroundColor(Color.rgb(23,19,39));
        if(Build.VERSION.SDK_INT>=30)panel.setOnApplyWindowInsetsListener((v,insets)->{android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout());v.setPadding(pad+safe.left,pad+safe.top,pad+safe.right,pad+safe.bottom);return insets;});
        panel.addView(text("DarkIdentity · Candidate enrollment",24));
        panel.addView(text("Isolated test accounts only. No login, recovery or Mobile authority. Copy account and realm from the authorized Security page. Never enter passwords here.",15));
        owner=field("Account UUID",36);panel.addView(owner);realm=field("Realm",128);panel.addView(realm);
        create=new Button(this);create.setText("Create / show public key");create.setOnClickListener(v->begin("create"));panel.addView(create);
        challenge=field("Paste one-time challenge",2048);challenge.setSingleLine(false);challenge.setMinLines(3);panel.addView(challenge);
        sign=new Button(this);sign.setText("Sign enrollment challenge");sign.setOnClickListener(v->begin("sign"));panel.addView(sign);
        presence=new Button(this);presence.setText("Sign presence test (no authority)");presence.setOnClickListener(v->begin("presence"));panel.addView(presence);
        result=text("No result",15);result.setTextIsSelectable(true);panel.addView(result);
        copy=new Button(this);copy.setText("Copy public result");copy.setEnabled(false);copy.setOnClickListener(v->{if(!output.isEmpty()){ClipboardManager cm=getSystemService(ClipboardManager.class);if(cm!=null){cm.setPrimaryClip(ClipData.newPlainText("DarkIdentity candidate proof",output));Toast.makeText(this,"Copied",Toast.LENGTH_SHORT).show();}}});panel.addView(copy);
        remove=new Button(this);remove.setText("Delete local candidate key");
        remove.setOnClickListener(v->new android.app.AlertDialog.Builder(this).setTitle("Delete local candidate key?")
            .setMessage("First revoke the candidate in Account Security. Local deletion is irreversible and does not revoke the server record. Only this account/realm candidate alias is affected.")
            .setNegativeButton("Cancel",null).setPositiveButton("Continue",(dialog,which)->begin("delete")).show());panel.addView(remove);
        Button back=new Button(this);back.setText("Back");back.setOnClickListener(v->finish());panel.addView(back);
        scroll.addView(panel);setContentView(scroll);
        if(deliveryId!=null){
            String o=getIntent().getStringExtra("deliveryOwner"),r=getIntent().getStringExtra("deliveryRealm"),p=getIntent().getStringExtra("deliveryPayload");
            if(!DarkIdentityCandidateProof.validOwner(deliveryId)||!DarkIdentityCandidateProof.validOwner(deliveryTarget)||!DarkIdentityCandidateProof.validOwner(o)||!DarkIdentityCandidateProof.validRealm(r)||p==null||p.isEmpty()||p.length()>2048){finish();return;}
            owner.setText(o);realm.setText(r);challenge.setText(p);owner.setEnabled(false);realm.setEnabled(false);challenge.setEnabled(false);
            create.setVisibility(android.view.View.GONE);sign.setVisibility(android.view.View.GONE);copy.setVisibility(android.view.View.GONE);remove.setVisibility(android.view.View.GONE);
            presence.setText("Confirm presence and send signed result");result.setText("Requested by your account. This test grants no permissions. Back cancels locally; unsigned requests expire.");
        }
    }
    private TextView text(String value,int size){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(Color.rgb(238,232,247));t.setPadding(0,8,0,12);return t;}
    private EditText field(String hint,int max){EditText e=new EditText(this);e.setHint(hint);e.setTextColor(Color.WHITE);e.setHintTextColor(Color.LTGRAY);e.setSingleLine();e.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);e.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(max)});e.setSaveEnabled(false);e.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);return e;}
    private void enable(boolean enabled){create.setEnabled(enabled);sign.setEnabled(enabled);presence.setEnabled(enabled);remove.setEnabled(enabled);owner.setEnabled(enabled&&deliveryId==null);realm.setEnabled(enabled&&deliveryId==null);challenge.setEnabled(enabled&&deliveryId==null);copy.setEnabled(enabled&&!output.isEmpty());}
    private void begin(String operation){
        boolean signing="sign".equals(operation)||"presence".equals(operation);
        if(pending||deliveryId!=null&&!"presence".equals(operation))return;
        output="";copy.setEnabled(false);
        String o=owner.getText().toString().trim(),r=realm.getText().toString().trim(),c=signing?challenge.getText().toString().trim():null;
        if(!DarkIdentityCandidateProof.validOwner(o)||!DarkIdentityCandidateProof.validRealm(r)||(signing&&(c==null||c.isEmpty()))){result.setText("Check account, realm and challenge.");return;}
        KeyguardManager manager=getSystemService(KeyguardManager.class);
        if(manager==null||!manager.isDeviceSecure()){result.setText("Secure screen lock required.");return;}
        Intent confirm=manager.createConfirmDeviceCredentialIntent("DarkIdentity candidate", (signing?("presence".equals(operation)?"Sign presence test only":"Sign enrollment challenge"):"delete".equals(operation)?"Delete local candidate key":"Create or read candidate key")+"\n"+r+"\n"+o);
        if(confirm==null){result.setText("Device confirmation unavailable.");return;}
        pending=true;pendingOwner=o;pendingRealm=r;pendingChallenge=c;pendingOperation=operation;enable(false);result.setText("Waiting for device confirmation");
        try{startActivityForResult(confirm,CONFIRM);}catch(RuntimeException e){pending=false;enable(true);result.setText("Confirmation unavailable.");}
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);if(requestCode!=CONFIRM||!pending)return;
        if(resultCode!=RESULT_OK){pending=false;pendingOwner=null;pendingRealm=null;pendingChallenge=null;pendingOperation=null;enable(true);result.setText("Cancelled.");return;}
        final String o=pendingOwner,r=pendingRealm,c=pendingChallenge,operation=pendingOperation;
        pendingOwner=null;pendingRealm=null;pendingChallenge=null;pendingOperation=null;if(deliveryId==null)challenge.setText("");
        final String delivery=deliveryId,target=deliveryTarget;
        new Thread(()->{
            String value="",message="Operation failed. Check the exact account, realm, key and challenge expiry.";
            try{if("delete".equals(operation)){deleteCandidate(o,r);message="Local candidate key removed. Server revocation must be verified separately.";}else if(delivery!=null){
                AgentCredential agent=AgentCredential.load(getApplicationContext());if(agent==null||!target.equals(agent.id))throw new IllegalStateException("Device changed");
                String signature=perform(o,r,c,true,target,delivery);
                org.json.JSONObject response=(org.json.JSONObject)MobileAgentActivity.call("presence/complete",new org.json.JSONObject().put("id",agent.id).put("requestId",delivery).put("signature",signature),agent);
                if(!delivery.equals(response.optString("challengeId"))||!response.has("authorityGranted")||response.getBoolean("authorityGranted"))throw new IllegalStateException("Invalid receipt");
                message="Presence signature verified by Auth. No permissions granted.";
            }else{value=perform(o,r,c,"presence".equals(operation),null,null);message=c==null?"Public key (paste into Security page):":"Signature (paste into Security page):";}}catch(Exception ignored){}
            final String v=value,m=message;
            runOnUiThread(()->{if(isFinishing()||isDestroyed())return;output=v;pending=false;enable(true);result.setText(m+(v.isEmpty()?"":"\n"+v));if(delivery!=null&&m.startsWith("Presence signature verified"))presence.setEnabled(false);});
        },"darkidentity-candidate").start();
    }
    private static String aliasFor(String owner,String realm)throws Exception{
        if(!DarkIdentityCandidateProof.validOwner(owner)||!DarkIdentityCandidateProof.validRealm(realm))throw new IllegalArgumentException();
        return "mysticego.darkidentity.candidate.v1."+DarkIdentityCandidateProof.fingerprint((realm+"\n"+owner).getBytes(StandardCharsets.UTF_8));
    }
    private static synchronized void deleteCandidate(String owner,String realm)throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);String alias=aliasFor(owner,realm);
        if(store.containsAlias(alias))store.deleteEntry(alias);
        if(store.containsAlias(alias))throw new IllegalStateException("Key deletion not confirmed");
    }
    private static synchronized String perform(String owner,String realm,String challenge,boolean presence,String target,String requestId)throws Exception{
        String alias=aliasFor(owner,realm);
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(!store.containsAlias(alias)){
            if(challenge!=null)throw new IllegalStateException("No candidate key");
            KeyPairGenerator generator=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
            KeyGenParameterSpec.Builder spec=new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).setUserAuthenticationRequired(true);
            if(Build.VERSION.SDK_INT>=30)spec.setUserAuthenticationParameters(30,KeyProperties.AUTH_DEVICE_CREDENTIAL);else spec.setUserAuthenticationValidityDurationSeconds(30);
            generator.initialize(spec.build());generator.generateKeyPair();
        }
        byte[] pub=store.getCertificate(alias).getPublicKey().getEncoded();
        if(challenge==null)return Base64.getEncoder().encodeToString(pub);
        byte[] payload=DarkIdentityCandidateProof.validate(challenge,realm,owner,DarkIdentityCandidateProof.fingerprint(pub),System.currentTimeMillis()/1000,presence,target,requestId);
        PrivateKey key=(PrivateKey)store.getKey(alias,null);
        if(key.getEncoded()!=null)throw new IllegalStateException("Exportable private key");
        Signature signer=Signature.getInstance("SHA256withECDSA");signer.initSign(key);signer.update(payload);
        return Base64.getEncoder().encodeToString(signer.sign());
    }
}
