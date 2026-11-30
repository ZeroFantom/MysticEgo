package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.telecom.TelecomManager;
import android.widget.*;
import androidx.activity.ComponentActivity;
import java.util.ArrayList;

/** Local-only phonebook. No WebView bridge, cloud upload or call recording. */
public final class PhoneActivity extends ComponentActivity {
    private EditText number;
    private TextView status;
    private static final int CONTACTS=501, CALL=502, EXPORT=503;
    private String pendingCard;
    private String pendingNumber;
    static boolean validNumber(String value){
        return PhoneContactCard.validNumber(value);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int pad=MysticUi.dp(this,18);root.setPadding(pad,pad,pad,pad);
        TextView eyebrow=new TextView(this);MysticUi.body(eyebrow,"MYSTICEGO  /  COMMUNICATION");root.addView(eyebrow);
        TextView title=new TextView(this);MysticUi.title(title,"Телефон",30);root.addView(title);
        TextView subtitle=new TextView(this);MysticUi.body(subtitle,"Мобильная связь · локальные контакты");root.addView(subtitle);
        LinearLayout dialCard=new LinearLayout(this);dialCard.setOrientation(LinearLayout.VERTICAL);
        dialCard.setBackground(MysticUi.card(this,MysticUi.SURFACE,24));dialCard.setPadding(pad,pad,pad,pad);
        LinearLayout.LayoutParams cardParams=new LinearLayout.LayoutParams(-1,-2);cardParams.setMargins(0,pad,0,pad);root.addView(dialCard,cardParams);
        number=new EditText(this);number.setHint("Введите номер");number.setTextColor(MysticUi.INK);number.setHintTextColor(MysticUi.MUTED);
        number.setTextSize(28);number.setGravity(android.view.Gravity.CENTER);number.setSingleLine(true);
        number.setInputType(android.text.InputType.TYPE_CLASS_PHONE);number.setSelectAllOnFocus(false);
        number.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(24)});
        number.setContentDescription("Номер телефона");dialCard.addView(number,new LinearLayout.LayoutParams(-1,-2));
        if(Intent.ACTION_DIAL.equals(getIntent().getAction())&&getIntent().getData()!=null&&"tel".equals(getIntent().getData().getScheme())){
            String proposed=getIntent().getData().getSchemeSpecificPart();if(validNumber(proposed))number.setText(proposed);
        }
        GridLayout keypad=new GridLayout(this);keypad.setColumnCount(3);
        String[] keys={"1","2","3","4","5","6","7","8","9","+","0","⌫"};
        for(int i=0;i<keys.length;i++){
            String key=keys[i];Button b=new Button(this);b.setText(key);MysticUi.button(b,false);b.setTextSize(23);
            b.setContentDescription(key.equals("⌫")?"Удалить последнюю цифру":key.equals("+")?"Плюс":key);
            b.setOnClickListener(v->{
                String value=number.getText().toString();
                if(key.equals("⌫")){if(!value.isEmpty())number.setText(value.substring(0,value.length()-1));}
                else if(value.length()<21&&(!key.equals("+")||value.isEmpty()))number.append(key);
                number.setSelection(number.length());
            });
            GridLayout.LayoutParams cell=new GridLayout.LayoutParams(GridLayout.spec(i/3),GridLayout.spec(i%3,1f));cell.width=0;cell.height=-2;
            int margin=MysticUi.dp(this,4);cell.setMargins(margin,margin,margin,margin);keypad.addView(b,cell);
        }
        dialCard.addView(keypad,new LinearLayout.LayoutParams(-1,-2));
        Button dial=new Button(this);dial.setText("Позвонить");MysticUi.button(dial,true);dial.setOnClickListener(v->confirmCall());
        LinearLayout.LayoutParams dialParams=new LinearLayout.LayoutParams(-1,-2);dialParams.topMargin=MysticUi.dp(this,12);dialCard.addView(dial,dialParams);
        Button contacts=new Button(this);contacts.setText("Контакты Android");MysticUi.button(contacts,false);contacts.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED)showContacts();
            else requestPermissions(new String[]{Manifest.permission.READ_CONTACTS},CONTACTS);
        });root.addView(contacts);
        Button export=new Button(this);export.setText("Сохранить контакт · vCard");MysticUi.button(export,false);
        export.setOnClickListener(v->exportContact());root.addView(export);
        Button add=new Button(this);add.setText("Добавить номер в контакты Android");MysticUi.button(add,false);
        add.setOnClickListener(v->{
            String target=number.getText().toString().trim().replaceAll("[ ().-]","");
            if(!validNumber(target)){status.setText("Введите номер.");return;}
            Intent insert=new Intent(Intent.ACTION_INSERT,ContactsContract.Contacts.CONTENT_URI);
            insert.putExtra(ContactsContract.Intents.Insert.PHONE,target);
            try{startActivity(insert);}catch(android.content.ActivityNotFoundException ex){status.setText("Редактор контактов недоступен.");}
        });root.addView(add);
        status=new TextView(this);MysticUi.body(status,"Контакты остаются на телефоне. Обычный звонок тарифицируется оператором.");
        status.setPadding(0,pad,0,pad);root.addView(status);
        Button settings=new Button(this);settings.setText("Системные приложения по умолчанию");MysticUi.button(settings,false);settings.setOnClickListener(v->{
            try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));}
            catch(android.content.ActivityNotFoundException ex){status.setText("Настройки системной роли недоступны.");}
        });root.addView(settings);
        TextView note=new TextView(this);MysticUi.body(note,"Пилот: звонок обслуживает системная телефония. MysticEgo пока не заменяет системный экран входящего звонка.");
        note.setPadding(0,pad,0,0);root.addView(note);
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackground(MysticUi.backdrop());
        MysticUi.safeInsets(scroll,0);scroll.addView(root);setContentView(scroll);scroll.requestApplyInsets();MysticUi.appear(root);
    }
    private void showContacts(){
        if(checkSelfPermission(Manifest.permission.READ_CONTACTS)!=PackageManager.PERMISSION_GRANTED)return;
        var rows=new ArrayList<String>();var numbers=new ArrayList<String>();
        var phone=ContactsContract.CommonDataKinds.Phone.CONTENT_URI;
        try(Cursor c=getContentResolver().query(phone,new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,ContactsContract.CommonDataKinds.Phone.NUMBER},null,null,ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME+" ASC")){
            if(c!=null)while(c.moveToNext()&&rows.size()<2000){
                String raw=c.getString(1);if(raw==null)continue;
                String normalized=raw.replaceAll("[ ().-]","");
                if(!validNumber(normalized))continue;
                String name=c.getString(0);rows.add((name==null?"Контакт":name)+" · "+normalized);numbers.add(normalized);
            }
        }catch(SecurityException ex){status.setText("Доступ к контактам отозван.");return;}
        if(rows.isEmpty()){status.setText("Нет доступных телефонных контактов.");return;}
        LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        int pad=MysticUi.dp(this,12);panel.setPadding(pad,pad,pad,pad);
        EditText search=new EditText(this);search.setSingleLine(true);search.setHint("Имя или номер");panel.addView(search);
        ListView list=new ListView(this);ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_list_item_1,rows);
        list.setAdapter(adapter);panel.addView(list,new LinearLayout.LayoutParams(-1,MysticUi.dp(this,320)));
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Контакты").setView(panel).setNegativeButton("Закрыть",null).create();
        search.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence v,int start,int count,int after){}
            public void onTextChanged(CharSequence v,int start,int before,int count){adapter.getFilter().filter(v);}
            public void afterTextChanged(android.text.Editable v){}
        });
        list.setOnItemClickListener((parent,view,position,id)->{
            String selected=adapter.getItem(position);int index=rows.indexOf(selected);
            if(index>=0){number.setText(numbers.get(index));dialog.dismiss();}
        });
        dialog.show();
    }
    private void exportContact(){
        String target=number.getText().toString().trim().replaceAll("[ ().-]","");
        if(!validNumber(target)){status.setText("Введите номер для экспорта.");return;}
        EditText name=new EditText(this);name.setSingleLine(true);name.setHint("Имя контакта (необязательно)");
        name.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(100)});
        new AlertDialog.Builder(this).setTitle("Сохранить один контакт").setMessage("В файл попадут только введённое имя и номер "+target+". Выберите место сохранения самостоятельно.").setView(name)
            .setPositiveButton("Выбрать файл",(d,w)->{
                try{
                    pendingCard=PhoneContactCard.encode(name.getText().toString(),target);
                    Intent create=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/vcard");
                    create.putExtra(Intent.EXTRA_TITLE,"mysticego-contact.vcf");
                    startActivityForResult(create,EXPORT);
                }catch(RuntimeException ex){pendingCard=null;status.setText("Не удалось подготовить контакт.");}
            }).setNegativeButton("Отмена",null).show();
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=EXPORT)return;
        String card=pendingCard;pendingCard=null;
        if(result!=RESULT_OK||data==null||card==null)return;
        Uri uri=data.getData();
        if(uri==null||!"content".equals(uri.getScheme()))return;
        try(java.io.OutputStream out=getContentResolver().openOutputStream(uri,"wt")){
            if(out==null)throw new java.io.IOException();
            out.write(card.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            status.setText("Контакт сохранён. Откройте vCard в приложении контактов на другом устройстве.");
        }catch(java.io.IOException|SecurityException ex){status.setText("Не удалось сохранить контакт.");}
    }
    private void confirmCall(){
        String target=number.getText().toString().trim().replaceAll("[ ().-]","");
        if(!validNumber(target)){status.setText("Введите обычный телефонный номер. USSD и специальные команды не поддерживаются.");return;}
        new AlertDialog.Builder(this).setTitle("Позвонить "+target+"?")
            .setMessage("Будет использована системная мобильная связь. Возможна тарификация оператором.")
            .setPositiveButton("Позвонить",(d,w)->{
                if(checkSelfPermission(Manifest.permission.CALL_PHONE)==PackageManager.PERMISSION_GRANTED)place(target);
                else{pendingNumber=target;requestPermissions(new String[]{Manifest.permission.CALL_PHONE},CALL);}
            }).setNegativeButton("Отмена",null).show();
    }
    private void place(String target){
        if(!validNumber(target)||checkSelfPermission(Manifest.permission.CALL_PHONE)!=PackageManager.PERMISSION_GRANTED)return;
        TelecomManager telecom=getSystemService(TelecomManager.class);
        try{
            if(telecom==null)throw new IllegalStateException();
            telecom.placeCall(Uri.fromParts("tel",target,null),new Bundle());
        }catch(SecurityException|IllegalStateException ex){status.setText("Системная телефония недоступна. Используйте штатное приложение телефона.");}
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==CONTACTS&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)showContacts();
        if(request==CALL){
            String target=pendingNumber;pendingNumber=null;
            if(target!=null&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED){
                new AlertDialog.Builder(this).setTitle("Подтвердите звонок "+target).setPositiveButton("Позвонить",(d,w)->place(target)).setNegativeButton("Отмена",null).show();
            }
        }
    }
}
