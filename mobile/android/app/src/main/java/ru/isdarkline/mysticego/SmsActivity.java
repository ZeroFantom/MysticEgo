package ru.isdarkline.mysticego;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Telephony;
import android.telephony.SmsManager;
import android.telephony.PhoneNumberUtils;
import android.widget.*;
import androidx.activity.ComponentActivity;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Local carrier SMS. The message provider and outgoing texts never enter a WebView. */
public final class SmsActivity extends ComponentActivity {
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final ContentObserver observer=new ContentObserver(new Handler(Looper.getMainLooper())){
        @Override public void onChange(boolean selfChange){load();}
    };
    private EditText address;
    private MessageComposer composer;
    private TextView status;
    private ListView list;
    private Button read;
    private boolean observing;
    private int generation;
    private PhoneUi ui;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        ConversationPage root = new ConversationPage(this, "SMS");
        ui = root.ui;
        address=new EditText(this);
        address.setInputType(android.text.InputType.TYPE_CLASS_PHONE);
        address.setSingleLine(true);
        address.setHint(R.string.workspace_recipient);
        ui.field(address);
        address.setText(state==null?getIntent().getStringExtra("number"):state.getString("number"));
        root.control(address);
        read=new Button(this);
        ui.button(read,false);
        read.setText(R.string.workspace_sms_read);
        read.setOnClickListener(v->requestPermissions(new String[]{Manifest.permission.READ_SMS},11));
        LinearLayout.LayoutParams boundary = new LinearLayout.LayoutParams(-1,-2);
        boundary.topMargin = MysticUi.dp(this,8);
        read.setLayoutParams(boundary);
        root.control(read);
        status=new TextView(this);
        ui.label(status,"",14,false);
        status.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.control(status);
        list=new ListView(this);

        composer=new MessageComposer(this,getString(R.string.workspace_sms_text),getString(R.string.workspace_sms_send));
        if(state!=null)composer.input.setText(state.getString("draft"));
        composer.send.setOnClickListener(v->prepareSend());
        root.conversation(list,composer);
        setContentView(root);
    }

    private boolean granted(String permission){return checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED;}
    private void prepareSend(){
        String target=PhoneNumberUtils.stripSeparators(address.getText().toString());
        String body=composer.input.getText().toString();
        if(!PhoneContactCard.validNumber(target)){address.setError(getString(R.string.workspace_sms_number));return;}
        if(body.trim().isEmpty())return;
        if(!granted(Manifest.permission.SEND_SMS)){
            requestPermissions(new String[]{Manifest.permission.SEND_SMS},12);
            return;
        }
        ui.dialog().setTitle(getString(R.string.workspace_sms_confirm,target))
            .setMessage(R.string.workspace_sms_price)
            .setPositiveButton(R.string.workspace_send,(d,i)->send(target,body)).setNegativeButton(R.string.phone_cancel,null).show();
    }
    private void send(String target,String body){
        if(!granted(Manifest.permission.SEND_SMS))return;
        try{
            SmsManager manager=SmsManager.getDefault();
            ArrayList<String> parts=manager.divideMessage(body);
            if(parts.size()==1)manager.sendTextMessage(target,null,body,null,null);
            else manager.sendMultipartTextMessage(target,null,parts,null,null);
            composer.input.setText("");
            status.setText(R.string.workspace_sms_queued);
        }catch(IllegalArgumentException|IllegalStateException|SecurityException|UnsupportedOperationException ex){
            status.setText(R.string.workspace_sms_error);
        }
    }

    private void load(){
        int version=++generation;
        read.setVisibility(granted(Manifest.permission.READ_SMS)?android.view.View.GONE:android.view.View.VISIBLE);
        if(!granted(Manifest.permission.READ_SMS)){list.setAdapter(null);return;}
        worker.execute(()->{
            ArrayList<String> rows=new ArrayList<>(),numbers=new ArrayList<>();
            boolean failed=false;
            try(Cursor c=getContentResolver().query(Telephony.Sms.CONTENT_URI,
                    new String[]{"address","body","type","date"},"type IN (1,2)",null,"date DESC")){
                if(c!=null)while(rows.size()<100 && c.moveToNext()){
                    String who=c.getString(0);
                    numbers.add(who);
                    String time=java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT,java.text.DateFormat.SHORT).format(new java.util.Date(c.getLong(3)));
                    rows.add(getString(c.getInt(2)==2?R.string.workspace_sms_to:R.string.workspace_sms_from,who==null?"—":who)+" · "+time+"\n"+c.getString(1));
                }
            }catch(RuntimeException ex){failed=true;}
            boolean unavailable=failed;
            runOnUiThread(()->{
                if(isDestroyed()||version!=generation||!granted(Manifest.permission.READ_SMS))return;
                status.setText(unavailable?R.string.workspace_sms_unavailable:rows.isEmpty()?R.string.workspace_sms_none:R.string.workspace_sms_recent);
                list.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_list_item_1,rows) {
                    @Override public android.view.View getView(int position,android.view.View previous,android.view.ViewGroup parent) {
                        TextView text=(TextView)super.getView(position,previous,parent);
                        text.setSingleLine(false);
                        text.setTextColor(ui.ink);
                        text.setTextSize(16);
                        int pad=MysticUi.dp(getContext(),12);
                        text.setPadding(pad,pad,pad,pad);
                        return text;
                    }
                });
                list.setOnItemClickListener((parent,view,index,id)->{
                    String recipient=numbers.get(index);
                    if(recipient!=null)address.setText(recipient);
                });
            });
        });
    }
    private void refreshAccess(){
        if(granted(Manifest.permission.READ_SMS)&&!observing){
            try{getContentResolver().registerContentObserver(Telephony.Sms.CONTENT_URI,true,observer);observing=true;}
            catch(SecurityException ignored){status.setText(R.string.workspace_sms_unavailable);}
        }
        load();
    }
    @Override protected void onStart(){super.onStart();refreshAccess();}
    @Override protected void onStop(){
        generation++;
        if(observing){getContentResolver().unregisterContentObserver(observer);observing=false;}
        super.onStop();
    }
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        state.putString("number",address.getText().toString());
        state.putString("draft",composer.input.getText().toString());
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==11){refreshAccess();if(!granted(Manifest.permission.READ_SMS))status.setText(R.string.workspace_sms_permission);}
        if(code==12){
            if(granted(Manifest.permission.SEND_SMS)){prepareSend();return;}
            String target=PhoneNumberUtils.stripSeparators(address.getText().toString());
            if(!PhoneContactCard.validNumber(target))return;
            ui.dialog().setTitle(R.string.workspace_sms_other)
                .setMessage(R.string.workspace_sms_denied)
                .setPositiveButton(R.string.workspace_open,(d,i)->{
                    try{startActivity(new Intent(Intent.ACTION_SENDTO,Uri.fromParts("smsto",target,null))
                        .putExtra("sms_body",composer.input.getText().toString()));}
                    catch(android.content.ActivityNotFoundException ex){status.setText(R.string.workspace_sms_missing);}
                }).setNegativeButton(R.string.phone_cancel,null).show();
        }
    }
}
