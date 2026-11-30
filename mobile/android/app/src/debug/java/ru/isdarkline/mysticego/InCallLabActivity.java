package ru.isdarkline.mysticego;

import android.os.Bundle;
import android.telecom.Call;
import android.telecom.TelecomManager;
import android.view.WindowManager;
import android.widget.*;
import androidx.activity.ComponentActivity;

/** Debug call UI. No recording, logs, account calls, or automatic answer. */
public final class InCallLabActivity extends ComponentActivity {
    private LinearLayout body;
    private Call keypadFor;
    private final Runnable observer=this::render;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(android.os.Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true);}
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED|WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|WindowManager.LayoutParams.FLAG_SECURE);
        body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);
        int p=MysticUi.dp(this,20);body.setPadding(p,p,p,p);
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackground(MysticUi.backdrop());
        MysticUi.safeInsets(scroll,0);scroll.addView(body);setContentView(scroll);scroll.requestApplyInsets();
    }
    @Override protected void onStart(){super.onStart();InCallLabService.observer=observer;render();}
    @Override protected void onStop(){if(InCallLabService.observer==observer)InCallLabService.observer=null;if(InCallLabService.current!=null)InCallLabService.current.stopDigit();super.onStop();}
    private void button(LinearLayout panel,String text,boolean primary,Runnable action){
        Button b=new Button(this);b.setText(text);MysticUi.button(b,primary);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=MysticUi.dp(this,8);
        panel.addView(b,lp);b.setOnClickListener(v->action.run());
    }
    private void render(){
        body.removeAllViews();TextView title=new TextView(this);MysticUi.title(title,"MysticEgo · Вызовы",28);body.addView(title);
        InCallLabService service=InCallLabService.current;
        if(service==null||service.snapshot().isEmpty()){
            TextView empty=new TextView(this);MysticUi.body(empty,"Нет текущих вызовов.");body.addView(empty);button(body,"Закрыть",false,this::finish);return;
        }
        if(service.hasAudio()){
            LinearLayout audio=new LinearLayout(this);audio.setOrientation(LinearLayout.VERTICAL);
            int pad=MysticUi.dp(this,16);audio.setPadding(pad,pad,pad,pad);audio.setBackground(MysticUi.card(this,MysticUi.SURFACE,20));body.addView(audio);
            TextView heading=new TextView(this);MysticUi.title(heading,"Звук",20);audio.addView(heading);
            button(audio,service.muted()?"Включить микрофон":"Выключить микрофон",false,service::toggleMute);
            for(InCallLabService.AudioChoice choice:service.audioChoices())
                button(audio,(choice.selected()?"✓  ":"")+choice.name(),choice.selected(),choice.choose());
            if(!service.audioError().isEmpty()){TextView message=new TextView(this);MysticUi.body(message,service.audioError());audio.addView(message);}
        }
        if(keypadFor!=null&&!service.snapshot().contains(keypadFor))keypadFor=null;
        for(Call c:service.snapshot()){
            LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);int p=MysticUi.dp(this,16);
            card.setPadding(p,p,p,p);card.setBackground(MysticUi.card(this,MysticUi.SURFACE,20));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=p;body.addView(card,lp);
            Call.Details d=c.getDetails();
            boolean visible=d.getHandlePresentation()==TelecomManager.PRESENTATION_ALLOWED;
            String name=d.getCallerDisplayNamePresentation()==TelecomManager.PRESENTATION_ALLOWED?d.getCallerDisplayName():null;
            String number=visible&&d.getHandle()!=null?d.getHandle().getSchemeSpecificPart():null;
            TextView who=new TextView(this);MysticUi.title(who,name!=null&&!name.trim().isEmpty()?name:number==null?"Номер скрыт":number,23);card.addView(who);
            int state=c.getState();TextView info=new TextView(this);
            MysticUi.body(info,state==Call.STATE_RINGING?"Входящий вызов":state==Call.STATE_ACTIVE?"Разговор":state==Call.STATE_HOLDING?"На удержании":"Соединение");card.addView(info);
            if(state==Call.STATE_RINGING)button(card,"Ответить голосом",true,()->service.answer(c));
            if(state==Call.STATE_HOLDING||state==Call.STATE_ACTIVE&&d.can(Call.Details.CAPABILITY_HOLD))button(card,state==Call.STATE_HOLDING?"Продолжить":"Удержать",false,()->service.toggleHold(c));
            if(state==Call.STATE_ACTIVE){
                button(card,keypadFor==c?"Скрыть клавиатуру":"Клавиатура · DTMF",false,()->{keypadFor=keypadFor==c?null:c;render();});
                if(keypadFor==c){
                    GridLayout grid=new GridLayout(this);grid.setColumnCount(3);
                    String keys="123456789*0#";
                    for(int i=0;i<keys.length();i++){
                        char digit=keys.charAt(i);Button key=new Button(this);key.setText(String.valueOf(digit));MysticUi.button(key,false);
                        key.setContentDescription(digit=='*'?"Звёздочка":digit=='#'?"Решётка":String.valueOf(digit));
                        key.setOnClickListener(v->service.digit(c,digit));
                        GridLayout.LayoutParams cell=new GridLayout.LayoutParams(GridLayout.spec(i/3),GridLayout.spec(i%3,1f));cell.width=0;cell.height=-2;
                        int margin=MysticUi.dp(this,4);cell.setMargins(margin,margin,margin,margin);grid.addView(key,cell);
                    }
                    card.addView(grid,new LinearLayout.LayoutParams(-1,-2));
                }
            }
            button(card,state==Call.STATE_RINGING?"Отклонить":"Завершить",false,()->service.end(c));
        }
    }
}
