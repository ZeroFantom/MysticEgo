package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.role.RoleManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.CallLog;
import android.view.WindowManager;
import android.widget.*;
import androidx.activity.ComponentActivity;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

/** Local, read-only history, available only while the debug app holds ROLE_DIALER. */
public final class CallHistoryLabActivity extends ComponentActivity {
    private static final int PERMISSION=905;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private LinearLayout rows;
    private TextView status;
    private boolean missedOnly;
    private int epoch;
    record Entry(String number,String name,int type,long date,long duration){}
    private boolean roleHeld(){
        if(Build.VERSION.SDK_INT<29)return false;
        RoleManager manager=getSystemService(RoleManager.class);
        return manager!=null&&manager.isRoleHeld(RoleManager.ROLE_DIALER);
    }
    private boolean permitted(){return roleHeld()&&checkSelfPermission(Manifest.permission.READ_CALL_LOG)==PackageManager.PERMISSION_GRANTED;}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int pad=MysticUi.dp(this,18);root.setPadding(pad,pad,pad,pad);root.setBackground(MysticUi.backdrop());
        TextView title=new TextView(this);MysticUi.title(title,"История звонков",28);root.addView(title);
        status=new TextView(this);MysticUi.body(status,"Записи остаются на устройстве.");root.addView(status);
        Button allow=new Button(this);allow.setText("Открыть историю");MysticUi.button(allow,true);
        allow.setOnClickListener(v->{if(!roleHeld()){status.setText("Доступно только тестовой системной звонилке.");return;}
            if(!permitted())requestPermissions(new String[]{Manifest.permission.READ_CALL_LOG},PERMISSION);else load();});root.addView(allow);
        Button filter=new Button(this);filter.setText("Только пропущенные");MysticUi.button(filter,false);
        filter.setOnClickListener(v->{missedOnly=!missedOnly;filter.setText(missedOnly?"Показать все":"Только пропущенные");load();});root.addView(filter);
        rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll=new ScrollView(this);scroll.addView(rows);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);MysticUi.safeInsets(root,pad);root.requestApplyInsets();
    }
    @Override protected void onStart(){super.onStart();if(permitted())load();}
    @Override protected void onStop(){epoch++;rows.removeAllViews();super.onStop();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==PERMISSION){if(permitted())load();else status.setText("Разрешение не предоставлено.");}
    }
    private void load(){
        final int request=++epoch;rows.removeAllViews();
        if(!permitted()){status.setText("Требуется роль телефона и разрешение на историю.");return;}
        status.setText("Загрузка…");final boolean missed=missedOnly;
        worker.execute(()->{
            List<Entry> entries=new ArrayList<>();boolean success=false;
            Uri uri=CallLog.Calls.CONTENT_URI.buildUpon().appendQueryParameter(CallLog.Calls.LIMIT_PARAM_KEY,"100").build();
            String[] fields={CallLog.Calls.NUMBER,CallLog.Calls.CACHED_NAME,CallLog.Calls.TYPE,CallLog.Calls.DATE,CallLog.Calls.DURATION,CallLog.Calls.NUMBER_PRESENTATION};
            try{
                if(permitted())try(Cursor cursor=getContentResolver().query(uri,fields,missed?CallLog.Calls.TYPE+"=?":null,missed?new String[]{String.valueOf(CallLog.Calls.MISSED_TYPE)}:null,CallLog.Calls.DATE+" DESC")){
                    if(cursor!=null){
                        while(cursor.moveToNext()&&entries.size()<100){
                            boolean visible=cursor.getInt(5)==CallLog.Calls.PRESENTATION_ALLOWED;
                            entries.add(new Entry(visible?cursor.getString(0):null,visible?cursor.getString(1):null,cursor.getInt(2),cursor.getLong(3),Math.max(0,cursor.getLong(4))));
                        }
                        success=true;
                    }
                }
            }catch(RuntimeException ignored){entries.clear();}
            final boolean ok=success;
            runOnUiThread(()->{if(request!=epoch||isFinishing()||isDestroyed())return;
                if(!permitted()||!ok){rows.removeAllViews();status.setText("История недоступна.");return;}
                render(entries);});
        });
    }
    static String typeLabel(int type){
        return switch(type){
            case CallLog.Calls.INCOMING_TYPE -> "Входящий";
            case CallLog.Calls.OUTGOING_TYPE -> "Исходящий";
            case CallLog.Calls.MISSED_TYPE -> "Пропущенный";
            case CallLog.Calls.REJECTED_TYPE -> "Отклонённый";
            case CallLog.Calls.BLOCKED_TYPE -> "Заблокированный";
            default -> "Другой вызов";
        };
    }
    private void render(List<Entry> entries){
        status.setText(entries.isEmpty()?"Нет записей.":"Последние "+entries.size()+" · локально");
        for(Entry e:entries){
            LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);
            int p=MysticUi.dp(this,12);card.setPadding(p,p,p,p);card.setBackground(MysticUi.card(this,MysticUi.SURFACE,18));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=p;rows.addView(card,lp);
            TextView name=new TextView(this);MysticUi.title(name,e.name()!=null&&!e.name().trim().isEmpty()?e.name():e.number()==null?"Номер скрыт":e.number(),19);card.addView(name);
            TextView meta=new TextView(this);MysticUi.body(meta,typeLabel(e.type())+" · "+java.text.DateFormat.getDateTimeInstance().format(new Date(e.date()))+" · "+e.duration()+" с");card.addView(meta);
            if(PhoneContactCard.validNumber(e.number())){
                Button dial=new Button(this);dial.setText("Открыть номер");MysticUi.button(dial,false);
                dial.setOnClickListener(v->{if(permitted())startActivity(new Intent(this,PhoneActivity.class).setAction(Intent.ACTION_DIAL).setData(Uri.fromParts("tel",e.number(),null)));else load();});card.addView(dial);
            }
        }
    }
}
