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
import android.provider.ContactsContract;
import java.util.HashMap;
import java.util.Map;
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
    private static final int PERMISSION=905, CONTACTS=906;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private LinearLayout rows;
    private TextView status;
    private int typeFilter,knownFilter;
    private boolean grouped;
    private List<CallHistoryGroups.Entry> cached=java.util.Collections.emptyList();
    private Spinner knownSelector;
    private boolean resolvedContacts;
    private int epoch;
    record LocalContact(String key,String name){}
    private boolean contactsAllowed(){return checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED;}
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
        LinearLayout tabs=new LinearLayout(this);
        Button recent=new Button(this),people=new Button(this);recent.setText("Недавние");people.setText("По людям");
        MysticUi.button(recent,true);MysticUi.button(people,false);
        tabs.addView(recent,new LinearLayout.LayoutParams(0,-2,1));tabs.addView(people,new LinearLayout.LayoutParams(0,-2,1));root.addView(tabs);
        recent.setOnClickListener(v->{grouped=false;MysticUi.button(recent,true);MysticUi.button(people,false);showFiltered();});
        people.setOnClickListener(v->{grouped=true;MysticUi.button(recent,false);MysticUi.button(people,true);showFiltered();});
        String[] types={"Все звонки","Пропущенные","Исходящие","Входящие"};
        int[] codes={0,CallLog.Calls.MISSED_TYPE,CallLog.Calls.OUTGOING_TYPE,CallLog.Calls.INCOMING_TYPE};
        Spinner type=new Spinner(this);type.setContentDescription("Тип вызова");
        type.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,types));root.addView(type);
        type.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){
            public void onNothingSelected(AdapterView<?> parent){}
            public void onItemSelected(AdapterView<?> parent,android.view.View view,int position,long id){typeFilter=codes[position];showFiltered();}
        });
        knownSelector=new Spinner(this);knownSelector.setContentDescription("Известность номера");
        knownSelector.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Все номера","Только мои контакты","Только неизвестные"}));root.addView(knownSelector);
        knownSelector.setEnabled(false);
        knownSelector.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){
            public void onNothingSelected(AdapterView<?> parent){}
            public void onItemSelected(AdapterView<?> parent,android.view.View view,int position,long id){knownFilter=position;showFiltered();}
        });
        Button contacts=new Button(this);contacts.setText("Сопоставить с телефонной книгой");MysticUi.button(contacts,false);
        contacts.setOnClickListener(v->{if(!permitted()){status.setText("Сначала откройте историю.");return;}if(contactsAllowed())load();else requestPermissions(new String[]{Manifest.permission.READ_CONTACTS},CONTACTS);});root.addView(contacts);
        rows=new LinearLayout(this);rows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll=new ScrollView(this);scroll.addView(rows);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);MysticUi.safeInsets(root,pad);root.requestApplyInsets();
    }
    @Override protected void onStart(){super.onStart();if(permitted())load();}
    @Override protected void onStop(){epoch++;cached=java.util.Collections.emptyList();resolvedContacts=false;knownSelector.setEnabled(false);rows.removeAllViews();super.onStop();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==PERMISSION||request==CONTACTS){if(permitted())load();else status.setText("Разрешение не предоставлено.");}
    }
    private void load(){
        final int request=++epoch;cached=java.util.Collections.emptyList();resolvedContacts=false;knownSelector.setEnabled(false);rows.removeAllViews();
        if(!permitted()){status.setText("Требуется роль телефона и разрешение на историю.");return;}
        status.setText("Загрузка…");final boolean lookup=contactsAllowed();
        worker.execute(()->{
            List<CallHistoryGroups.Entry> entries=new ArrayList<>();boolean success=false;boolean resolved=lookup;
            Map<String,LocalContact> matches=new HashMap<>();
            Uri uri=CallLog.Calls.CONTENT_URI.buildUpon().appendQueryParameter(CallLog.Calls.LIMIT_PARAM_KEY,"100").build();
            String[] fields={CallLog.Calls.NUMBER,CallLog.Calls.CACHED_NAME,CallLog.Calls.TYPE,CallLog.Calls.DATE,CallLog.Calls.DURATION,CallLog.Calls.NUMBER_PRESENTATION};
            try{
                if(permitted())try(Cursor cursor=getContentResolver().query(uri,fields,null,null,CallLog.Calls.DATE+" DESC")){
                    if(cursor!=null){
                        while(cursor.moveToNext()&&entries.size()<100){
                            boolean visible=cursor.getInt(5)==CallLog.Calls.PRESENTATION_ALLOWED;
                            String number=visible?cursor.getString(0):null,name=visible?cursor.getString(1):null;
                            String key=CallHistoryGroups.numberKey(number);LocalContact contact=null;
                            if(lookup&&key!=null){
                                if(!matches.containsKey(key)){
                                    try{matches.put(key,findContact(key));}catch(RuntimeException ex){resolved=false;matches.put(key,null);}
                                }
                                contact=matches.get(key);
                            }
                            entries.add(new CallHistoryGroups.Entry(number,contact!=null?contact.name():name,contact!=null?contact.key():null,contact!=null,cursor.getInt(2),cursor.getLong(3),Math.max(0,cursor.getLong(4))));
                        }
                        success=true;
                    }
                }
            }catch(RuntimeException ignored){entries.clear();}
            final boolean ok=success,knownReady=resolved;
            runOnUiThread(()->{if(request!=epoch||isFinishing()||isDestroyed())return;
                if(!permitted()||!ok){rows.removeAllViews();status.setText("История недоступна.");return;}
                if(lookup&&!contactsAllowed()){load();return;}
                cached=entries;resolvedContacts=knownReady&&contactsAllowed();knownSelector.setEnabled(resolvedContacts);if(!resolvedContacts){knownFilter=0;knownSelector.setSelection(0);}showFiltered();});
        });
    }
    private LocalContact findContact(String number){
        if(!contactsAllowed())throw new SecurityException();
        Uri uri=Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI,Uri.encode(number));
        try(Cursor c=getContentResolver().query(uri,new String[]{ContactsContract.PhoneLookup._ID,ContactsContract.PhoneLookup.DISPLAY_NAME},null,null,null)){
            if(c==null)throw new IllegalStateException("Contacts unavailable");
            if(!c.moveToFirst())return null;
            LocalContact first=new LocalContact(c.getString(0),c.getString(1));
            while(c.moveToNext())if(!java.util.Objects.equals(first.key(),c.getString(0)))return null; // Ambiguous match.
            return first;
        }
    }
    private void showFiltered(){
        if(rows==null)return;
        rows.removeAllViews();
        if(!permitted()){cached=java.util.Collections.emptyList();status.setText("История недоступна.");return;}
        if(resolvedContacts&&!contactsAllowed()){load();return;}
        List<CallHistoryGroups.Entry> entries=CallHistoryGroups.filter(cached,typeFilter,resolvedContacts?knownFilter:0);
        status.setText((entries.isEmpty()?"Нет подходящих записей.":entries.size()+" вызовов в последних 100 записях")+(resolvedContacts?" · локальные контакты":" · фильтр контактов требует разрешения и успешного чтения"));
        if(grouped)for(CallHistoryGroups.Group g:CallHistoryGroups.group(entries)){
            LinearLayout card=card();CallHistoryGroups.Entry e=g.newest();
            TextView name=new TextView(this);MysticUi.title(name,label(e),20);card.addView(name);
            TextView detail=new TextView(this);MysticUi.body(detail,g.entries().size()+" вызовов · пропущено "+g.missed(CallLog.Calls.MISSED_TYPE)+" · "+date(e));card.addView(detail);
            LinearLayout list=new LinearLayout(this);list.setOrientation(LinearLayout.VERTICAL);list.setVisibility(android.view.View.GONE);
            Button expand=new Button(this);expand.setText("Показать звонки");MysticUi.button(expand,false);card.addView(expand);
            expand.setOnClickListener(v->{if(!permitted()){showFiltered();return;}boolean open=list.getVisibility()!=android.view.View.VISIBLE;list.setVisibility(open?android.view.View.VISIBLE:android.view.View.GONE);expand.setText(open?"Скрыть звонки":"Показать звонки");});
            for(CallHistoryGroups.Entry row:g.entries())appendEntry(list,row,false);
            card.addView(list);
        }else for(CallHistoryGroups.Entry e:entries)appendEntry(rows,e,true);
    }
    private String label(CallHistoryGroups.Entry e){return e.name()!=null&&!e.name().trim().isEmpty()?e.name():e.number()==null?"Номер скрыт":e.number();}
    private String date(CallHistoryGroups.Entry e){return java.text.DateFormat.getDateTimeInstance().format(new Date(e.date()));}
    private LinearLayout card(){
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);
        int p=MysticUi.dp(this,12);card.setPadding(p,p,p,p);card.setBackground(MysticUi.card(this,MysticUi.SURFACE,18));
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=p;rows.addView(card,lp);return card;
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
    private android.content.SharedPreferences aliases(){return getSharedPreferences("phone-lab-local-aliases",MODE_PRIVATE);}
    private void profileDialog(String number){
        if(!permitted())return;
        LinearLayout fields=new LinearLayout(this);fields.setOrientation(LinearLayout.VERTICAL);
        int pad=MysticUi.dp(this,16);fields.setPadding(pad,pad,pad,pad);
        EditText tag=new EditText(this);tag.setSingleLine(true);tag.setHint("Личная подпись / тег");tag.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(60)});
        tag.setText(aliases().getString("tag:"+number,""));fields.addView(tag);
        EditText id=new EditText(this);id.setSingleLine(true);id.setHint("ID игрока MysticEgo (UUID)");id.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(36)});
        id.setText(aliases().getString("id:"+number,""));fields.addView(id);
        TextView note=new TextView(this);MysticUi.body(note,"Личная связь, заданная вами вручную. Не подтверждает владельца номера. Хранится на этом устройстве, не передаётся другим аккаунтам или в федерацию. Открытие карточки передаёт только ID игрока.");fields.addView(note);
        android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(this).setTitle("Игровая карточка и тег").setView(fields)
            .setPositiveButton("Сохранить и открыть",null).setNeutralButton("Удалить связь",(d,w)->{if(permitted()){aliases().edit().remove("tag:"+number).remove("id:"+number).apply();showFiltered();}})
            .setNegativeButton("Отмена",null).create();
        dialog.setOnShowListener(ignored->dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            if(!permitted()){dialog.dismiss();return;}
            String raw=id.getText().toString().trim(),label=tag.getText().toString().trim();
            if(label.codePoints().anyMatch(Character::isISOControl)){tag.setError("Недопустимые символы");return;}
            String canonical="";
            if(!raw.isEmpty()){
                try{canonical=java.util.UUID.fromString(raw).toString();if(!canonical.equalsIgnoreCase(raw)||canonical.equals("00000000-0000-0000-0000-000000000000"))throw new IllegalArgumentException();}
                catch(IllegalArgumentException ex){id.setError("Введите точный ID игрока");return;}
            }
            aliases().edit().putString("tag:"+number,label).putString("id:"+number,canonical).apply();
            dialog.dismiss();showFiltered();
            if(!canonical.isEmpty())try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(MobileRoutes.ORIGIN+"/audit-portal/players/"+canonical)));}
            catch(android.content.ActivityNotFoundException ex){status.setText("Нет приложения для открытия карточки.");}
        }));
        dialog.show();
    }
    private void appendEntry(LinearLayout parent,CallHistoryGroups.Entry e,boolean separate){
        LinearLayout card=separate?card():new LinearLayout(this);
        if(!separate){card.setOrientation(LinearLayout.VERTICAL);parent.addView(card);}
        TextView name=new TextView(this);MysticUi.title(name,label(e),19);card.addView(name);
        TextView meta=new TextView(this);MysticUi.body(meta,typeLabel(e.type())+" · "+date(e)+" · "+e.duration()+" с"+(resolvedContacts?(e.known()?" · В контактах":" · Неизвестный"):""));card.addView(meta);
        String number=CallHistoryGroups.numberKey(e.number());
        if(number!=null){
            Button dial=new Button(this);dial.setText("Открыть номер");MysticUi.button(dial,false);
            dial.setOnClickListener(v->{if(permitted())startActivity(new Intent(this,PhoneActivity.class).setAction(Intent.ACTION_DIAL).setData(Uri.fromParts("tel",number,null)));else load();});card.addView(dial);
            String localTag=aliases().getString("tag:"+number,"");
            if(!localTag.isEmpty()){TextView tag=new TextView(this);MysticUi.body(tag,"Мой тег: "+localTag);card.addView(tag);}
            Button profile=new Button(this);profile.setText("Игровой профиль / личный тег");MysticUi.button(profile,false);
            profile.setOnClickListener(v->profileDialog(number));card.addView(profile);
        }
    }
}
