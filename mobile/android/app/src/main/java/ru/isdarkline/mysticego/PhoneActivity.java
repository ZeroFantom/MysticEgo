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
    private static final int CONTACTS=501, CALL=502;
    private String pendingNumber;
    static boolean validNumber(String value){
        return value!=null&&value.matches("[+]?[0-9]{1,20}");
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(18*getResources().getDisplayMetrics().density);root.setPadding(pad,pad,pad,pad);
        TextView title=new TextView(this);title.setText("MysticEgo · Телефон");title.setTextSize(24);root.addView(title);
        number=new EditText(this);number.setHint("Номер телефона");number.setInputType(android.text.InputType.TYPE_CLASS_PHONE);root.addView(number);
        if(Intent.ACTION_DIAL.equals(getIntent().getAction())&&getIntent().getData()!=null&&"tel".equals(getIntent().getData().getScheme())){
            String proposed=getIntent().getData().getSchemeSpecificPart();if(validNumber(proposed))number.setText(proposed);
        }
        Button dial=new Button(this);dial.setText("Позвонить через мобильную сеть");dial.setOnClickListener(v->confirmCall());root.addView(dial);
        Button contacts=new Button(this);contacts.setText("Открыть контакты Android");contacts.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED)showContacts();
            else requestPermissions(new String[]{Manifest.permission.READ_CONTACTS},CONTACTS);
        });root.addView(contacts);
        status=new TextView(this);status.setText("Контакты читаются только на телефоне. Никакой автоматической синхронизации. Обычный звонок тарифицируется оператором.");root.addView(status);
        Button settings=new Button(this);settings.setText("Настройки приложения по умолчанию");settings.setOnClickListener(v->{
            try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));}
            catch(android.content.ActivityNotFoundException ex){status.setText("Настройки системной роли недоступны.");}
        });root.addView(settings);
        TextView note=new TextView(this);note.setText("Пилот: звонок обслуживает системная телефония. MysticEgo пока не заменяет системный экран входящего звонка.");root.addView(note);
        ScrollView scroll=new ScrollView(this);scroll.addView(root);setContentView(scroll);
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
        new AlertDialog.Builder(this).setTitle("Контакты · до 2000 номеров").setItems(rows.toArray(new String[0]),(d,i)->number.setText(numbers.get(i))).setNegativeButton("Отмена",null).show();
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
