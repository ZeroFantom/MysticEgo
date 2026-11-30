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
    @Override protected void onStop(){if(InCallLabService.observer==observer)InCallLabService.observer=null;super.onStop();}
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
        for(Call c:service.snapshot()){
            LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);int p=MysticUi.dp(this,16);
            card.setPadding(p,p,p,p);card.setBackground(MysticUi.card(this,MysticUi.SURFACE,20));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=p;body.addView(card,lp);
            Call.Details d=c.getDetails();
            boolean visible=d.getHandlePresentation()==TelecomManager.PRESENTATION_ALLOWED;
            String name=visible?d.getCallerDisplayName():null;
            String number=visible&&d.getHandle()!=null?d.getHandle().getSchemeSpecificPart():null;
            TextView who=new TextView(this);MysticUi.title(who,name!=null&&!name.trim().isEmpty()?name:number==null?"Номер скрыт":number,23);card.addView(who);
            int state=c.getState();TextView info=new TextView(this);
            MysticUi.body(info,state==Call.STATE_RINGING?"Входящий вызов":state==Call.STATE_ACTIVE?"Разговор":state==Call.STATE_HOLDING?"На удержании":"Соединение");card.addView(info);
            if(state==Call.STATE_RINGING)button(card,"Ответить голосом",true,()->service.answer(c));
            if(state==Call.STATE_HOLDING||state==Call.STATE_ACTIVE&&d.can(Call.Details.CAPABILITY_HOLD))button(card,state==Call.STATE_HOLDING?"Продолжить":"Удержать",false,()->service.toggleHold(c));
            button(card,state==Call.STATE_RINGING?"Отклонить":"Завершить",false,()->service.end(c));
        }
    }
}
