package ru.isdarkline.mysticego;

import android.app.*;
import android.content.Intent;
import android.os.Build;
import android.telecom.Call;
import android.telecom.CallAudioState;
import android.telecom.CallEndpoint;
import android.telecom.CallEndpointException;
import android.os.Handler;
import android.os.OutcomeReceiver;
import androidx.annotation.RequiresApi;
import android.telecom.InCallService;
import android.telecom.VideoProfile;
import java.util.ArrayList;
import java.util.List;
import java.util.IdentityHashMap;
import java.util.UUID;
import static ru.isdarkline.mysticego.CallNoticePolicy.Action.*;

/** Debug-only Telecom UI bridge. All state stays in this process; never forwards call data to WebView. */
public final class InCallLabService extends InCallService {
    static InCallLabService current;
    static Runnable observer;
    private final List<Call> calls=new ArrayList<>();
    private final Handler telecomEvents=new Handler(android.os.Looper.getMainLooper());
    private final Handler tones=new Handler(android.os.Looper.getMainLooper());
    private Call sounding;
    private final Runnable stopTone=this::stopDigit;
    private boolean muted;
    private CallAudioState legacyAudio;
    private List<CallEndpoint> endpoints=new ArrayList<>();
    private CallEndpoint endpoint;
    private String audioError="";
    record AudioChoice(String name,boolean selected,Runnable choose){}
    boolean muted(){return muted;}
    String audioError(){return audioError;}
    boolean hasAudio(){return calls.stream().anyMatch(c->c.getState()==Call.STATE_ACTIVE);}
    void toggleMute(){if(hasAudio())setMuted(!muted);}
    private void notifyUi(){if(current==this&&observer!=null)observer.run();}
    @Override public void onCallAudioStateChanged(CallAudioState state){
        super.onCallAudioStateChanged(state);
        if(Build.VERSION.SDK_INT<34){legacyAudio=state;muted=state.isMuted();notifyUi();}
    }
    @RequiresApi(34) @Override public void onMuteStateChanged(boolean value){muted=value;notifyUi();}
    @RequiresApi(34) @Override public void onCallEndpointChanged(CallEndpoint value){endpoint=value;audioError="";notifyUi();}
    @RequiresApi(34) @Override public void onAvailableCallEndpointsChanged(List<CallEndpoint> values){endpoints=new ArrayList<>(values);notifyUi();}
    List<AudioChoice> audioChoices(){
        List<AudioChoice> result=new ArrayList<>();
        if(!hasAudio())return result;
        if(Build.VERSION.SDK_INT>=34){
            for(CallEndpoint e:endpoints){
                String label=e.getEndpointName().toString();
                result.add(new AudioChoice(label,endpoint!=null&&endpoint.getIdentifier().equals(e.getIdentifier()),()->chooseEndpoint(e)));
            }
        }else if(legacyAudio!=null){
            int[] routes={CallAudioState.ROUTE_EARPIECE,CallAudioState.ROUTE_SPEAKER,CallAudioState.ROUTE_WIRED_HEADSET,CallAudioState.ROUTE_BLUETOOTH};
            String[] labels={"Динамик у уха","Громкая связь","Проводная гарнитура","Bluetooth"};
            for(int i=0;i<routes.length;i++){int route=routes[i];if((legacyAudio.getSupportedRouteMask()&route)!=0)
                result.add(new AudioChoice(labels[i],legacyAudio.getRoute()==route,()->{if(hasAudio()&&legacyAudio!=null&&(legacyAudio.getSupportedRouteMask()&route)!=0)setAudioRoute(route);}));}
        }
        return result;
    }
    @RequiresApi(34) private void chooseEndpoint(CallEndpoint choice){
        if(!hasAudio()||!endpoints.contains(choice))return;
        audioError="";
        requestCallEndpointChange(choice,getMainExecutor(),new OutcomeReceiver<Void,CallEndpointException>(){
            @Override public void onResult(Void ignored){/* Selection confirmed only by endpoint callback. */}
            @Override public void onError(CallEndpointException error){audioError="Не удалось переключить аудиоустройство.";notifyUi();}
        });
    }
    static boolean validDigit(char digit){return digit>='0'&&digit<='9'||digit=='*'||digit=='#';}
    void digit(Call call,char digit){
        if(!calls.contains(call)||call.getState()!=Call.STATE_ACTIVE||!validDigit(digit))return;
        stopDigit();call.playDtmfTone(digit);sounding=call;tones.postDelayed(stopTone,180);
    }
    void stopDigit(){
        tones.removeCallbacks(stopTone);Call previous=sounding;sounding=null;if(previous!=null)previous.stopDtmfTone();
    }
    static final String INCOMING="mystic-phone-lab-incoming",ONGOING="mystic-phone-lab-ongoing";
    private static final int NOTICE=874;
    static final String EXTRA_SHOW_DIALPAD="ru.isdarkline.mysticego.SHOW_DIALPAD";
    private final IdentityHashMap<Call,String> tokens=new IdentityHashMap<>();
    private final List<PendingIntent> buttons=new ArrayList<>();
    private final java.util.Set<Call> opened=java.util.Collections.newSetFromMap(new IdentityHashMap<>());
    private final java.util.Set<Call> alerted=java.util.Collections.newSetFromMap(new IdentityHashMap<>());
    private CallNoticePolicy notice;
    private NotificationManager manager;
    private final Call.Callback callback=new Call.Callback(){
        @Override public void onStateChanged(Call call,int state){
            if(sounding==call&&state!=Call.STATE_ACTIVE)stopDigit();
            if(tokens.containsKey(call))refresh();
        }
        @Override public void onDetailsChanged(Call call,Call.Details details){
            if(tokens.containsKey(call))refresh();
        }
        @Override public void onParentChanged(Call call,Call parent){
            if(tokens.containsKey(call))refresh();
        }
        @Override public void onCallDestroyed(Call call){remove(call);}
    };

    @Override public void onCreate(){
        super.onCreate();
        current=this;
        manager=getSystemService(NotificationManager.class);
        if(manager==null)return;
        try{
            manager.cancel(NOTICE); // Discard any inherited notification after process death.
            createChannel(INCOMING,"Входящие звонки · тест",NotificationManager.IMPORTANCE_HIGH);
            createChannel(ONGOING,"Текущие звонки · тест",NotificationManager.IMPORTANCE_DEFAULT);
        }catch(SecurityException denied){manager=null;}
    }

    private void createChannel(String id,String title,int importance){
        NotificationChannel channel=new NotificationChannel(id,title,importance);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        channel.setSound(null,null); // Telecom alone owns the ringtone and vibration.
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
    }

    @Override public void onCallAdded(Call call){
        super.onCallAdded(call);
        if(current!=this||tokens.containsKey(call))return;
        tokens.put(call,UUID.randomUUID().toString());
        calls.add(call);
        call.registerCallback(callback,telecomEvents);
        refresh();
    }
    @Override public void onCallRemoved(Call call){
        remove(call);
        super.onCallRemoved(call);
    }
    private void remove(Call call){
        if(tokens.remove(call)==null)return;
        if(sounding==call)stopDigit();
        call.unregisterCallback(callback);
        calls.remove(call);
        opened.remove(call);
        alerted.remove(call);
        refresh();
    }
    String token(Call call){
        if(current!=this||call==null||!CallNoticePolicy.live(call.getState()))return null;
        return tokens.get(call);
    }
    List<Call> snapshot(){
        List<Call> live=new ArrayList<>();
        for(Call c:calls){
            // A conference and its children are not separate actionable calls.
            if(token(c)!=null&&token(c.getParent())==null)live.add(c);
        }
        live.sort(java.util.Comparator.comparingInt(c->CallNoticePolicy.priority(c.getState())));
        return live;
    }

    private Intent openIntent(){
        return new Intent(this,InCallLabActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
            |Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
    }
    @Override public void onBringToForeground(boolean showDialpad){
        if(current!=this||snapshot().isEmpty())return;
        try{startActivity(openIntent().putExtra(EXTRA_SHOW_DIALPAD,showDialpad));}
        catch(SecurityException|android.content.ActivityNotFoundException denied){/* Notification remains usable. */}
    }
    private void refresh(){
        if(current!=this)return;
        List<Call> live=snapshot();
        if(live.isEmpty())clearNotice();
        else{
            Call primary=live.get(0);
            int state=primary.getState();
            if(notice==null||!notice.matches(token(primary),state)){
                clearNotice();
                notice=new CallNoticePolicy(token(primary),state);
                boolean firstRing=state==Call.STATE_RINGING&&alerted.add(primary);
                postNotification(state,firstRing);
            }
            if(CallNoticePolicy.dialing(state)&&opened.add(primary))onBringToForeground(false);
        }
        notifyUi();
    }

    private PendingIntent button(CallNoticePolicy.Action action){
        Intent intent=new Intent(this,CallActionReceiver.class).setAction(notice.key(action));
        PendingIntent button=PendingIntent.getBroadcast(this,NOTICE,intent,
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_ONE_SHOT);
        buttons.add(button);
        return button;
    }

    private void clearNotice(){
        if(notice==null)return;
        notice=null;
        for(PendingIntent action:buttons)action.cancel();
        buttons.clear();
        if(manager!=null&&current==this){
            try{manager.cancel(NOTICE);}catch(SecurityException denied){/* Role withdrawn. */}
        }
    }

    private Notification.Builder basic(String channel,boolean ringing,PendingIntent open){
        String title=ringing?"Входящий вызов":"Текущий вызов";
        Notification redacted=new Notification.Builder(this,channel)
            .setSmallIcon(android.R.drawable.sym_call_incoming).setContentTitle("Телефон")
            .setContentText("Открыть управление вызовами").setContentIntent(open).build();
        return new Notification.Builder(this,channel)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title).setContentText("Открыть управление вызовами")
            .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(redacted).setLocalOnly(true).setOngoing(true)
            .setOnlyAlertOnce(true).setContentIntent(open);
    }

    private Notification.Action control(int icon,String text,CallNoticePolicy.Action action){
        return new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this,icon),
            text,button(action)).build();
    }

    @RequiresApi(31)
    private Notification incoming(PendingIntent open){
        Person person=new Person.Builder().setName("Входящий вызов").build();
        return basic(INCOMING,true,open).setFullScreenIntent(open,true)
            .setStyle(Notification.CallStyle.forIncomingCall(person,button(REJECT),button(ANSWER))).build();
    }

    private void postNotification(int state,boolean firstRing){
        boolean ringing=state==Call.STATE_RINGING;
        String channel=ringing?INCOMING:ONGOING;
        try{
            if(manager==null||!manager.areNotificationsEnabled())return;
            NotificationChannel settings=manager.getNotificationChannel(channel);
            if(settings==null||settings.getImportance()==NotificationManager.IMPORTANCE_NONE)return;
            PendingIntent open=PendingIntent.getActivity(this,NOTICE,openIntent(),PendingIntent.FLAG_IMMUTABLE);
            boolean fullScreen=firstRing&&(Build.VERSION.SDK_INT<34||manager.canUseFullScreenIntent());
            // Android requires CallStyle to have an FSI or foreground service. This is a
            // Telecom-bound UI, not an FGS. Never grant FSI to a non-ringing notification.
            if(fullScreen&&Build.VERSION.SDK_INT>=31){
                try{manager.notify(NOTICE,incoming(open));return;}
                catch(IllegalArgumentException|SecurityException denied){fullScreen=false;}
            }
            Notification.Builder builder=basic(channel,ringing,open);
            if(fullScreen)builder.setFullScreenIntent(open,true);
            if(ringing){
                builder.addAction(control(android.R.drawable.ic_menu_close_clear_cancel,"Отклонить",REJECT));
                builder.addAction(control(android.R.drawable.sym_call_incoming,"Ответить",ANSWER));
            }else if(CallNoticePolicy.allowed(HANG_UP,state)){
                builder.addAction(control(android.R.drawable.ic_menu_close_clear_cancel,"Завершить",HANG_UP));
            }
            manager.notify(NOTICE,builder.build());
        }catch(SecurityException|IllegalArgumentException denied){
            // Notification policy changed. Never launch an incoming UI behind the user's back.
        }
    }

    void notificationAction(String key){
        if(current!=this||notice==null)return;
        List<Call> live=snapshot();
        if(live.isEmpty())return;
        Call call=live.get(0);
        CallNoticePolicy.Action action=notice.consume(key,token(call),call.getState());
        if(action==null)return;
        CallNoticePolicy generation=notice;
        perform(call,action);
        // A failed command need not produce a callback. Restore fresh controls without
        // ever replaying a command or requesting another full-screen launch.
        tones.postDelayed(()->{
            if(current==this&&notice==generation){clearNotice();refresh();}
        },2500);
    }

    private void perform(Call call,CallNoticePolicy.Action action){
        if(token(call)==null||!CallNoticePolicy.allowed(action,call.getState())||!snapshot().contains(call))return;
        try{
            switch(action){
                case ANSWER -> call.answer(VideoProfile.STATE_AUDIO_ONLY);
                case REJECT -> call.reject(false,null);
                case HANG_UP -> call.disconnect();
            }
        }catch(SecurityException|IllegalStateException unavailable){refresh();}
    }
    void answer(Call call){perform(call,ANSWER);}
    void reject(Call call){perform(call,REJECT);}
    void disconnect(Call call){perform(call,HANG_UP);}
    void end(Call call){
        if(token(call)!=null)perform(call,call.getState()==Call.STATE_RINGING?REJECT:HANG_UP);
    }
    void toggleHold(Call call){
        if(token(call)==null||call.getDetails()==null||!snapshot().contains(call))return;
        if(call.getState()==Call.STATE_HOLDING)call.unhold();
        else if(call.getState()==Call.STATE_ACTIVE&&call.getDetails().can(Call.Details.CAPABILITY_HOLD))call.hold();
    }

    private void releaseCalls(){
        stopDigit();
        tones.removeCallbacksAndMessages(null);
        for(Call c:calls)c.unregisterCallback(callback);
        calls.clear();tokens.clear();opened.clear();alerted.clear();
        clearNotice();
        notifyUi();
    }
    @Override public boolean onUnbind(Intent intent){
        releaseCalls();
        return super.onUnbind(intent);
    }
    @Override public void onDestroy(){
        releaseCalls();
        if(current==this)current=null;
        super.onDestroy();
    }
}
