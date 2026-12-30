package ru.isdarkline.mysticego;

import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import androidx.activity.ComponentActivity;

/** Isolated rehearsal. Never uses Telecom, contact records, intents from other apps or a live account. */
public final class CallerPreviewActivity extends ComponentActivity {
    private ContactPhotos photos;
    private LinearLayout body;
    private int stage=0,style=0;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(state!=null){style=state.getInt("style");stage=state.getInt("stage");}
        photos=new ContactPhotos(this);
        body=CallerCard.screen(this,"✦  MysticEgo   ·   Предпросмотр");
        draw();
    }
    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);state.putInt("style",style);state.putInt("stage",stage);
    }
    private void change(int step){stage=step;draw();}
    private void draw(){
        body.removeAllViews();
        CallerCard card=new CallerCard(this,photos,stage==0?"Входящий звонок":stage==1?"Идёт разговор":"Звонок завершён",
            getResources().getConfiguration().screenHeightDp<540,stage==0,
            stage==0?()->change(1):null,stage<2?()->change(2):null);
        PhoneBook.Contact contact=new PhoneBook.Contact(style==2?"Номер скрыт":"Анна Мирова",null);
        AuditCardBridge.Peer demo=style==0?new AuditCardBridge.Peer("","Лира","S",R.drawable.audit_archivist):null;
        card.display(contact,style==2?null:"+1 202 555 0110",demo);
        body.addView(card);
        Button next=new Button(this);MysticUi.button(next,false);
        next.setText(stage!=0?"Повторить просмотр":style==0?"Показать без фото":style==1?"Показать скрытый номер":"Показать профиль Audit");
        next.setOnClickListener(v->{if(stage==0)style=(style+1)%3;change(0);});
        LinearLayout.LayoutParams layout=new LinearLayout.LayoutParams(-1,-2);
        layout.topMargin=MysticUi.dp(this,14);body.addView(next,layout);
    }
    @Override protected void onDestroy(){photos.clear();super.onDestroy();}
}
