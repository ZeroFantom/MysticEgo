package ru.isdarkline.mysticego;

import android.app.*;
import android.content.Intent;
import android.os.Build;
import android.telecom.Call;
import android.telecom.InCallService;
import android.telecom.VideoProfile;
import java.util.ArrayList;
import java.util.List;

/** Debug-only Telecom UI bridge. All state stays in this process; never forwards call data to WebView. */
public final class InCallLabService extends InCallService {
    static InCallLabService current;
    static Runnable observer;
    private final List<Call> calls=new ArrayList<>();
    private static final String INCOMING="mystic-phone-lab-incoming",ONGOING="mystic-phone-lab-ongoing";
    private static final int NOTICE=874;
    private final Call.Callback callback=new Call.Callback(){
        @Override public void onStateChanged(Call call,int state){refresh();}
        @Override public void onDetailsChanged(Call call,Call.Details details){refresh();}
    };
    @Override public void onCreate(){
        super.onCreate();current=this;
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(nm!=null){
            NotificationChannel incoming=new NotificationChannel(INCOMING,"Входящие звонки · тест",NotificationManager.IMPORTANCE_HIGH);
            incoming.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);incoming.setSound(null,null);
            nm.createNotificationChannel(incoming);
            NotificationChannel ongoing=new NotificationChannel(ONGOING,"Текущие звонки · тест",NotificationManager.IMPORTANCE_DEFAULT);
            ongoing.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);ongoing.setSound(null,null);nm.createNotificationChannel(ongoing);
        }
    }
    @Override public void onCallAdded(Call call){
        super.onCallAdded(call);calls.add(call);call.registerCallback(callback,new android.os.Handler(getMainLooper()));refresh();
    }
    @Override public void onCallRemoved(Call call){
        call.unregisterCallback(callback);calls.remove(call);super.onCallRemoved(call);refresh();
    }
    List<Call> snapshot(){return new ArrayList<>(calls);}
    private void refresh(){
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(nm!=null){
            boolean ringing=calls.stream().anyMatch(c->c.getState()==Call.STATE_RINGING);
            if(calls.isEmpty())nm.cancel(NOTICE);
            else{
                Intent open=new Intent(this,InCallLabActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent action=PendingIntent.getActivity(this,NOTICE,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder builder=new Notification.Builder(this,ringing?INCOMING:ONGOING)
                    .setSmallIcon(android.R.drawable.sym_call_incoming).setContentTitle(ringing?"Входящий звонок":"Звонок MysticEgo")
                    .setContentText("Открыть управление вызовами").setCategory(Notification.CATEGORY_CALL)
                    .setVisibility(Notification.VISIBILITY_PRIVATE).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(action);
                if(ringing&&(Build.VERSION.SDK_INT<34||nm.canUseFullScreenIntent()))builder.setFullScreenIntent(action,true);
                try{nm.notify(NOTICE,builder.build());}catch(SecurityException ignored){}
            }
        }
        if(observer!=null)observer.run();
    }
    void answer(Call call){if(calls.contains(call)&&call.getState()==Call.STATE_RINGING)call.answer(VideoProfile.STATE_AUDIO_ONLY);}
    void end(Call call){if(calls.contains(call)){if(call.getState()==Call.STATE_RINGING)call.reject(false,null);else call.disconnect();}}
    void toggleHold(Call call){
        if(!calls.contains(call))return;
        if(call.getState()==Call.STATE_HOLDING)call.unhold();
        else if(call.getState()==Call.STATE_ACTIVE&&call.getDetails().can(Call.Details.CAPABILITY_HOLD))call.hold();
    }
    @Override public void onDestroy(){
        for(Call c:calls)c.unregisterCallback(callback);calls.clear();
        if(current==this)current=null;
        NotificationManager nm=getSystemService(NotificationManager.class);if(nm!=null)nm.cancel(NOTICE);
        if(observer!=null)observer.run();super.onDestroy();
    }
}
