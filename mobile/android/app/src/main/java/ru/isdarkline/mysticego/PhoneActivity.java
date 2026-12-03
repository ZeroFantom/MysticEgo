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
    private static final int CALL=502;
    private ListView phonebook;
    private String pendingNumber;
    static boolean validNumber(String value){
        return PhoneContactCard.validNumber(value);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int pad=MysticUi.dp(this,18);root.setPadding(pad,pad,pad,pad);
        TextView title=new TextView(this);MysticUi.title(title,"Телефон",30);root.addView(title);
        TextView subtitle=new TextView(this);MysticUi.body(subtitle,"Мобильная связь · локальные контакты");root.addView(subtitle);
        LinearLayout dialCard=new LinearLayout(this);dialCard.setOrientation(LinearLayout.VERTICAL);
        dialCard.setGravity(android.view.Gravity.CENTER_HORIZONTAL);
        LinearLayout.LayoutParams cardParams=new LinearLayout.LayoutParams(-1,-2);cardParams.setMargins(0,pad,0,pad);root.addView(dialCard,cardParams);
        number=new EditText(this);number.setHint("Введите номер");number.setTextColor(MysticUi.INK);number.setHintTextColor(MysticUi.MUTED);
        number.setBackgroundColor(android.graphics.Color.TRANSPARENT);number.setShowSoftInputOnFocus(false);number.setTextSize(32);number.setGravity(android.view.Gravity.CENTER);number.setSingleLine(true);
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
            b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x337F70AE),MysticUi.card(this,MysticUi.SURFACE,32),null));
            cell.height=MysticUi.dp(this,56);int margin=MysticUi.dp(this,8);cell.setMargins(margin,margin,margin,margin);keypad.addView(b,cell);
        }
        dialCard.addView(keypad,new LinearLayout.LayoutParams(-1,-2));
        Button dial=new Button(this);dial.setText("Позвонить");MysticUi.button(dial,true);dial.setOnClickListener(v->confirmCall());
        LinearLayout.LayoutParams dialParams=new LinearLayout.LayoutParams(-1,-2);dialParams.topMargin=MysticUi.dp(this,12);dialCard.addView(dial,dialParams);
        status=new TextView(this);
        MysticUi.body(status,"Контакты");
        root.addView(status);
        LinearLayout page=new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackground(MysticUi.backdrop());
        // One scrolling surface for the keypad and a virtualized contact list.
        phonebook=new ListView(this);
        phonebook.addHeaderView(root,null,false);
        phonebook.setDividerHeight(0);
        phonebook.setOnItemClickListener((parent,view,position,id)->{
            Object row=parent.getItemAtPosition(position);
            if(row instanceof String){
                String entry=(String)row;
                number.setText(entry.substring(entry.lastIndexOf('\n')+1));
                phonebook.smoothScrollToPosition(0);
            }
        });
        page.addView(phonebook);
        MysticUi.safeInsets(page,0);
        setContentView(page);
    }
    @Override protected void onResume(){
        super.onResume();
        PhoneBook.refresh(this,(contacts,available)->{
            if(isDestroyed() || isFinishing())return;
            status.setText(available?"Контакты · "+contacts.size():"Контакты недоступны");
            phonebook.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_list_item_1,contacts));
        });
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
        if(request==CALL){
            String target=pendingNumber;pendingNumber=null;
            if(target!=null&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED){
                new AlertDialog.Builder(this).setTitle("Подтвердите звонок "+target).setPositiveButton("Позвонить",(d,w)->place(target)).setNegativeButton("Отмена",null).show();
            }
        }
    }
}
