package ru.isdarkline.mysticego;

import android.os.Bundle;
import android.telecom.Call;
import android.telecom.TelecomManager;
import android.view.WindowManager;
import android.widget.*;
import androidx.activity.ComponentActivity;

/** Debug call UI. No recording, phonebook upload or automatic answer. */
public final class InCallLabActivity extends ComponentActivity {
    private LinearLayout body;
    private PhoneUi ui;
    private Call keypadFor,firstRinging;
    private final Runnable observer=this::render;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(android.os.Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true);}
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED|WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|WindowManager.LayoutParams.FLAG_SECURE);
        ui=new PhoneUi(this);
        photos=new ContactPhotos(this);
        body=CallerCard.screen(this,getString(R.string.phone_title));
        showDialpad=getIntent().getBooleanExtra(InCallLabService.EXTRA_SHOW_DIALPAD,false);
    }
    private boolean started,showDialpad,locked;
    private ContactPhotos photos;
    private final java.util.Map<Call,Identity> identities=new java.util.IdentityHashMap<>();
    private final android.os.Handler updates=new android.os.Handler(android.os.Looper.getMainLooper());
    private AuditCardBridge audit;
    private static final class Identity {
        final String number;
        PhoneBook.Contact local;
        AuditCardBridge.Peer peer;
        Identity(String number){this.number=number;}
    }
    private boolean privateScreen(){
        android.app.KeyguardManager manager=getSystemService(android.app.KeyguardManager.class);
        return manager==null||manager.isKeyguardLocked()||manager.isDeviceLocked();
    }
    private void clearPeople(){
        identities.clear();
        updates.removeCallbacksAndMessages(null);
        photos.clear();
    }
    private final android.content.BroadcastReceiver screen=new android.content.BroadcastReceiver(){
        @Override public void onReceive(android.content.Context c,android.content.Intent intent){
            if(android.content.Intent.ACTION_SCREEN_OFF.equals(intent.getAction())){
                locked=true;clearPeople();render();
            }else checkLock();
        }
    };
    private void checkLock(){
        if(!started)return;
        boolean next=privateScreen();
        if(next!=locked||(!identities.isEmpty()&&!PhoneBook.canRead(this))){
            locked=next;clearPeople();render();
        }
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);if(focus)checkLock();
    }
    @Override protected void onNewIntent(android.content.Intent intent){
        super.onNewIntent(intent);
        if(intent.getBooleanExtra(InCallLabService.EXTRA_SHOW_DIALPAD,false)){showDialpad=true;render();}
    }
    @Override protected void onStart(){
        super.onStart();started=true;locked=privateScreen();
        android.content.IntentFilter filter=new android.content.IntentFilter(android.content.Intent.ACTION_SCREEN_OFF);
        filter.addAction(android.content.Intent.ACTION_USER_PRESENT);
        if(android.os.Build.VERSION.SDK_INT>=33)registerReceiver(screen,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(screen,filter);
        audit=AuditCardBridge.current();
        if(audit!=null)audit.watchCaller(()->{
            for(Identity value:identities.values())value.peer=null;
            if(started)render();
        });
        InCallLabService.observer=observer;
        render();
    }
    @Override protected void onStop(){
        started=false;unregisterReceiver(screen);
        if(InCallLabService.observer==observer)InCallLabService.observer=null;
        if(InCallLabService.current!=null)InCallLabService.current.stopDigit();
        if(audit!=null){audit.watchCaller(null);audit=null;}
        clearPeople();body.removeAllViews();keypadFor=null;
        super.onStop();
    }
    private String ordinaryNumber(Call.Details d){
        android.net.Uri handle=d.getHandle();
        if(handle==null)return null;
        return CallerPolicy.telephone(d.getHandlePresentation()==TelecomManager.PRESENTATION_ALLOWED,
                locked||privateScreen(),handle.getScheme(),handle.getSchemeSpecificPart());
    }
    private boolean current(Call call,Identity id){
        InCallLabService svc=InCallLabService.current;
        return started&&identities.get(call)==id&&svc!=null&&svc.snapshot().contains(call)
            &&PhoneBook.canRead(this)&&id.number.equals(ordinaryNumber(call.getDetails()));
    }
    private void lookup(Call call,Identity id){
        android.content.Context app=getApplicationContext();
        CallerIdentity.worker.execute(()->{
            PhoneBook.Contact match=CallerIdentity.find(app,id.number);
            if(match==null)return;
            updates.post(()->{
                if(!current(call,id))return;
                id.local=match;
                render();
                profile(call,id,0);
            });
        });
    }
    private void profile(Call call,Identity id,int attempt){
        // Only a saved link may be revalidated. A second call may arrive during the first check.
        if(!current(call,id)||audit==null||!audit.available())return;
        if(!audit.idle()){
            if(attempt<2)updates.postDelayed(()->profile(call,id,attempt+1),attempt==0?1000:3500);
            return;
        }
        android.content.SharedPreferences store=getSharedPreferences(PhoneBook.LINKS,MODE_PRIVATE);
        String lookup=id.local.lookup.toString();
        String prefix=ContactLinkKey.prefix(MobileRoutes.ORIGIN,lookup);
        if(store.getAll().keySet().stream().noneMatch(k->k.startsWith(prefix)))return;
        audit.owner(reply->{
            if(reply==null||!current(call,id)||audit==null||!audit.available())return;
            String key=ContactLinkKey.scoped(MobileRoutes.ORIGIN,lookup,reply.owner);
            String peer=store.getString(key,null);
            if(peer==null)return;
            audit.detail(reply.owner,peer,profile->{
                if(profile==null||!current(call,id)||!peer.equals(store.getString(key,null)))return;
                id.peer=profile.people.get(peer);
                if(id.peer==null)return;
                render();
                updates.postDelayed(()->{
                    if(identities.get(call)==id){id.peer=null;render();}
                },45_000);
            });
        });
    }
    private void identify(CallerCard card,Call call,Call.Details d){
        String phone=ordinaryNumber(d);
        boolean reveal=CallerPolicy.reveal(started,phone!=null,locked||privateScreen(),PhoneBook.canRead(this));
        Identity id=identities.get(call);
        if(id!=null&&(!reveal||!id.number.equals(phone))){identities.remove(call);id=null;}
        if(id==null&&reveal){
            id=new Identity(phone);identities.put(call,id);lookup(call,id);
        }
        String label=locked||privateScreen()?getString(R.string.phone_generic):phone==null?getString(R.string.phone_hidden):getString(R.string.phone_unknown);
        if(phone!=null&&d.getCallerDisplayNamePresentation()==TelecomManager.PRESENTATION_ALLOWED){
            String networkName=CallerPolicy.label(d.getCallerDisplayName());
            if(!networkName.isEmpty())label=networkName;
        }
        card.display(id!=null&&id.local!=null?id.local:new PhoneBook.Contact(label,null),phone,id==null?null:id.peer);
    }
    private void button(LinearLayout panel,String text,boolean primary,Runnable action){
        Button b=new Button(this);b.setText(text);ui.button(b,primary);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=MysticUi.dp(this,8);
        panel.addView(b,lp);b.setOnClickListener(v->action.run());
    }
    private void render(){
        if(!started)return;
        body.removeAllViews();
        InCallLabService service=InCallLabService.current;
        if(service==null||service.snapshot().isEmpty()){
            clearPeople();finish();return;
        }
        java.util.List<Call> calls=service.snapshot();
        identities.keySet().retainAll(calls);
        if(keypadFor!=null&&(!calls.contains(keypadFor)||keypadFor.getState()!=Call.STATE_ACTIVE))keypadFor=null;
        boolean ringingNow=calls.get(0).getState()==Call.STATE_RINGING;
        if(ringingNow&&firstRinging!=calls.get(0)){
            keypadFor=null;showDialpad=false;
            ScrollView scroll=(ScrollView)body.getParent().getParent();
            scroll.post(()->scroll.scrollTo(0,0));
        }
        firstRinging=ringingNow?calls.get(0):null;
        if(showDialpad&&!ringingNow){
            keypadFor=calls.stream().filter(c->c.getState()==Call.STATE_ACTIVE).findFirst().orElse(null);
            if(keypadFor!=null)showDialpad=false;
        }
        boolean compact=calls.size()>1||getResources().getConfiguration().screenHeightDp<540;
        for(Call c:calls){
            Call.Details d=c.getDetails();
            int state=c.getState();
            boolean ring=state==Call.STATE_RINGING;
            String label=switch(state){
                case Call.STATE_RINGING -> getString(R.string.phone_ringing);
                case Call.STATE_ACTIVE -> getString(R.string.phone_active);
                case Call.STATE_HOLDING -> getString(R.string.phone_held);
                case Call.STATE_DISCONNECTING -> getString(R.string.phone_ending);
                case Call.STATE_SELECT_PHONE_ACCOUNT -> getString(R.string.phone_sim);
                default -> getString(R.string.phone_connecting);
            };
            CallerCard card=new CallerCard(this,photos,label,compact,ring,
                ring?()->service.answer(c):null,ring?()->service.reject(c):()->service.disconnect(c));
            identify(card,c,d);
            body.addView(card,section());
            if(state==Call.STATE_SELECT_PHONE_ACCOUNT&&d.getExtras()!=null){
                java.util.List<android.telecom.PhoneAccountHandle> accounts=d.getExtras().getParcelableArrayList(
                    android.telecom.Call.AVAILABLE_PHONE_ACCOUNTS);
                if(accounts!=null)for(int i=0;i<accounts.size();i++){
                    android.telecom.PhoneAccountHandle account=accounts.get(i);
                    if(account!=null)button(card,"SIM "+(i+1),false,()->{
                        if(service.snapshot().contains(c)&&c.getState()==Call.STATE_SELECT_PHONE_ACCOUNT)c.phoneAccountSelected(account,false);
                    });
                }
            }
            if(state==Call.STATE_HOLDING||state==Call.STATE_ACTIVE&&d.can(Call.Details.CAPABILITY_HOLD))button(card,state==Call.STATE_HOLDING?getString(R.string.phone_resume):getString(R.string.phone_hold),false,()->service.toggleHold(c));
            if(!ringingNow&&state==Call.STATE_ACTIVE){
                button(card,keypadFor==c?getString(R.string.phone_hide_keypad):getString(R.string.phone_dtmf),false,()->{keypadFor=keypadFor==c?null:c;render();});
                if(keypadFor==c){
                    GridLayout grid=new GridLayout(this);grid.setColumnCount(3);
                    String keys="123456789*0#";
                    for(int i=0;i<keys.length();i++){
                        char digit=keys.charAt(i);Button key=new Button(this);key.setText(String.valueOf(digit));ui.button(key,false);
                        key.setContentDescription(digit=='*'?getString(R.string.phone_star):digit=='#'?getString(R.string.phone_hash):String.valueOf(digit));
                        key.setOnClickListener(v->service.digit(c,digit));
                        GridLayout.LayoutParams cell=new GridLayout.LayoutParams(GridLayout.spec(i/3),GridLayout.spec(i%3,1f));cell.width=0;cell.height=-2;
                        int margin=MysticUi.dp(this,4);cell.setMargins(margin,margin,margin,margin);grid.addView(key,cell);
                    }
                    card.addView(grid,new LinearLayout.LayoutParams(-1,-2));
                }
            }
        }
        if(service.hasAudio()&&!ringingNow){
            LinearLayout audio=new LinearLayout(this);audio.setOrientation(LinearLayout.VERTICAL);
            int pad=MysticUi.dp(this,16);audio.setPadding(pad,pad,pad,pad);audio.setBackground(MysticUi.card(this,ui.surface,20));body.addView(audio,section());
            TextView heading=new TextView(this);ui.label(heading,getString(R.string.phone_sound),20,true);audio.addView(heading);
            button(audio,service.muted()?getString(R.string.phone_unmute):getString(R.string.phone_mute),false,service::toggleMute);
            if(!locked&&!privateScreen())for(InCallLabService.AudioChoice choice:service.audioChoices())
                button(audio,(choice.selected()?"✓  ":"")+audioLabel(choice.name()),choice.selected(),choice.choose());
            if(!service.audioError().isEmpty()){TextView message=new TextView(this);ui.label(message,getString(R.string.phone_audio_error),15,false);audio.addView(message);}
        }
    }
    private String audioLabel(String name){
        // Newer Android versions already provide a localized endpoint or device name.
        if(android.os.Build.VERSION.SDK_INT>=34)return name;
        return switch(name){
            case "Динамик у уха" -> getString(R.string.phone_earpiece);
            case "Громкая связь" -> getString(R.string.phone_speaker);
            case "Проводная гарнитура" -> getString(R.string.phone_wired);
            default -> name;
        };
    }
    private LinearLayout.LayoutParams section(){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=MysticUi.dp(this,10);return p;
    }
}
