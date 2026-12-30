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
    private PhoneUi ui;
    private TextView empty;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        db=openOrCreateDatabase("saved.db",MODE_PRIVATE,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
        ConversationPage root = new ConversationPage(this,getString(R.string.workspace_saved));
        ui = root.ui;
        TextView subtitle = new TextView(this);
        ui.label(subtitle,getString(R.string.workspace_saved_about),15,false);
        root.control(subtitle);
        scroll=new ScrollView(this);
        messages=new LinearLayout(this);
        messages.setOrientation(LinearLayout.VERTICAL);
        messages.setGravity(Gravity.END);
        scroll.addView(messages);
        int pad = MysticUi.dp(this,16);
        messages.setPadding(0,pad/2,0,pad);
        empty = new TextView(this);
        ui.label(empty,getString(R.string.workspace_saved_blank),16,false);
        empty.setPadding(pad,pad,pad,pad);
        empty.setGravity(Gravity.CENTER);
        empty.setCompoundDrawablePadding(pad);
        empty.setCompoundDrawablesRelativeWithIntrinsicBounds(null,ui.icon(R.drawable.nav_saved,ui.accent),null,null);
        messages.addView(empty,new LinearLayout.LayoutParams(-1,-2));

        try(Cursor cursor=db.rawQuery("SELECT body FROM notes ORDER BY id",null)){
            while(cursor.moveToNext())append(cursor.getString(0));
        }
        MessageComposer composer=new MessageComposer(this,getString(R.string.workspace_saved_hint),getString(R.string.workspace_saved_save));
        draft=composer.input;
        draft.setText(getPreferences(MODE_PRIVATE).getString("draft",""));
        composer.send.setOnClickListener(v->{
            String body=draft.getText().toString().trim();
            if(body.isEmpty())return;
            ContentValues row=new ContentValues();
            row.put("body",body);
            if(db.insert("notes",null,row)==-1){draft.setError(getString(R.string.workspace_saved_error));return;}
            TextView note = append(body);
            MysticUi.appear(note);
            draft.setText("");
            getPreferences(MODE_PRIVATE).edit().remove("draft").apply();
            scroll.post(()->scroll.fullScroll(android.view.View.FOCUS_DOWN));
        });

        root.conversation(scroll,composer);
        setContentView(root);
        scroll.post(()->scroll.fullScroll(android.view.View.FOCUS_DOWN));
    }
    private TextView append(String body){
        empty.setVisibility(android.view.View.GONE);
        TextView bubble=new TextView(this);
        ui.label(bubble,body,16,false);
        bubble.setTextColor(ui.ink);
        int pad=MysticUi.dp(this,12);
        bubble.setMaxWidth(MysticUi.dp(this,540));
        bubble.setPadding(pad,pad,pad,pad);
        bubble.setBackground(MysticUi.card(this,ui.surface,18));
        bubble.setTextIsSelectable(true);
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-2,-2);
        params.topMargin=pad;
        params.setMarginStart(pad);
        messages.addView(bubble,params);
        return bubble;
    }
    @Override protected void onPause(){
        getPreferences(MODE_PRIVATE).edit().putString("draft",draft.getText().toString()).apply();
        super.onPause();
    }
    @Override protected void onDestroy(){db.close();super.onDestroy();}
}
