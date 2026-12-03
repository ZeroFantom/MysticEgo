package ru.isdarkline.mysticego;

import android.os.Bundle;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.view.Gravity;
import android.widget.*;
import androidx.activity.ComponentActivity;

/** Device-local saved messages and composer draft, available on cold offline launches. */
public final class SavedActivity extends ComponentActivity {
    private SQLiteDatabase db;
    private LinearLayout messages;
    private EditText draft;
    private ScrollView scroll;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        db=openOrCreateDatabase("saved.db",MODE_PRIVATE,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(MysticUi.BACK);
        MysticUi.safeInsets(root,MysticUi.dp(this,16));
        TextView title=new TextView(this);
        MysticUi.title(title,"Избранное",28);
        root.addView(title);
        TextView subtitle=new TextView(this);
        MysticUi.body(subtitle,"Личные заметки на этом телефоне");
        root.addView(subtitle);
        scroll=new ScrollView(this);
        messages=new LinearLayout(this);
        messages.setOrientation(LinearLayout.VERTICAL);
        messages.setGravity(Gravity.END);
        scroll.addView(messages);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        try(Cursor cursor=db.rawQuery("SELECT body FROM notes ORDER BY id",null)){
            while(cursor.moveToNext())append(cursor.getString(0));
        }
        LinearLayout composer=new LinearLayout(this);
        draft=new EditText(this);
        draft.setHint("Сообщение себе");
        draft.setMaxLines(5);
        draft.setText(getPreferences(MODE_PRIVATE).getString("draft",""));
        composer.addView(draft,new LinearLayout.LayoutParams(0,-2,1));
        Button send=new Button(this);
        MysticUi.button(send,true);
        send.setText("↑");
        send.setTextSize(22);
        send.setContentDescription("Сохранить сообщение");
        send.setOnClickListener(v->{
            String body=draft.getText().toString().trim();
            if(body.isEmpty())return;
            ContentValues row=new ContentValues();
            row.put("body",body);
            if(db.insert("notes",null,row)==-1){draft.setError("Не удалось сохранить");return;}
            append(body);
            draft.setText("");
            getPreferences(MODE_PRIVATE).edit().remove("draft").apply();
            scroll.post(()->scroll.fullScroll(android.view.View.FOCUS_DOWN));
        });
        composer.addView(send);
        root.addView(composer);
        setContentView(root);
        scroll.post(()->scroll.fullScroll(android.view.View.FOCUS_DOWN));
    }
    private void append(String body){
        TextView bubble=new TextView(this);
        MysticUi.body(bubble,body);
        bubble.setTextColor(MysticUi.INK);
        int pad=MysticUi.dp(this,12);
        bubble.setPadding(pad,pad,pad,pad);
        bubble.setBackground(MysticUi.card(this,MysticUi.SURFACE,18));
        bubble.setTextIsSelectable(true);
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-2,-2);
        params.topMargin=pad;
        messages.addView(bubble,params);
    }
    @Override protected void onPause(){
        getPreferences(MODE_PRIVATE).edit().putString("draft",draft.getText().toString()).apply();
        super.onPause();
    }
    @Override protected void onDestroy(){db.close();super.onDestroy();}
}
