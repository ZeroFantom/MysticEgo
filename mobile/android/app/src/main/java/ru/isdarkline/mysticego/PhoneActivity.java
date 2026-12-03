package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.telecom.TelecomManager;
import android.widget.*;
import androidx.activity.ComponentActivity;


/** Local-only phonebook. No WebView bridge, cloud upload or call recording. */
public final class PhoneActivity extends ComponentActivity {
    private EditText number;
    private TextView status;
    private EditText search;
    private ContactsAdapter contactsAdapter;
    private java.util.ArrayList<PhoneBook.Contact> all=new java.util.ArrayList<>();
    private ScrollView keypadScroll;
    private Button toggle;
    private static final int CALL=502;
    private ListView phonebook;
    private String pendingNumber;
    static boolean validNumber(String value){
        return PhoneContactCard.validNumber(value);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        LinearLayout page=new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(MysticUi.BACK);
        page.setFocusableInTouchMode(true);
        int pad=dp(16);
        LinearLayout header=new LinearLayout(this);
        header.setGravity(android.view.Gravity.CENTER_VERTICAL);
        header.setPadding(pad,dp(4),pad,0);
        page.addView(header);
        TextView title=new TextView(this);
        MysticUi.title(title,"Контакты",26);
        header.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        status=new TextView(this);
        MysticUi.body(status,"");
        header.addView(status);
        Button options=new Button(this);
        MysticUi.button(options,false);
        options.setText("⋮");
        options.setContentDescription("Действия телефона");
        LinearLayout.LayoutParams menuParams=new LinearLayout.LayoutParams(dp(48),dp(48));
        menuParams.leftMargin=dp(12);
        header.addView(options,menuParams);
        options.setOnClickListener(v->MysticActions.show(this,"Телефон",
            new String[]{"Добавить введённый номер в контакты","Приложения по умолчанию","Написать SMS"},new String[]{"＋","⚙","✉"},index->{
                Intent action=new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS);
                if(index==2){
                    String target=android.telephony.PhoneNumberUtils.stripSeparators(number.getText().toString());
                    if(!validNumber(target)){number.setError("Введите номер");return;}
                    action=new Intent(Intent.ACTION_SENDTO,Uri.fromParts("smsto",target,null));
                }
                if(index==0){
                    String target=android.telephony.PhoneNumberUtils.stripSeparators(number.getText().toString());
                    if(!validNumber(target)){number.setError("Введите номер");return;}
                    action=new Intent(Intent.ACTION_INSERT,ContactsContract.Contacts.CONTENT_URI)
                        .putExtra(ContactsContract.Intents.Insert.PHONE,target);
                }
                try{startActivity(action);}catch(android.content.ActivityNotFoundException ex){status.setText("Недоступно на этом устройстве.");}
            }));

        search=new EditText(this);
        search.setSingleLine(true);
        search.setTextSize(15);
        search.setHint("Имя или номер");
        search.setPadding(pad,0,pad,0);
        search.setBackground(MysticUi.card(this,MysticUi.SURFACE,18));
        LinearLayout.LayoutParams searchParams=new LinearLayout.LayoutParams(-1,dp(48));
        searchParams.setMargins(pad,dp(8),pad,dp(6));
        page.addView(search,searchParams);
        phonebook=new ListView(this);
        phonebook.setPadding(pad,0,pad,0);
        phonebook.setDivider(new android.graphics.drawable.ColorDrawable(0x224F426C));
        phonebook.setDividerHeight(dp(1));
        page.addView(phonebook,new LinearLayout.LayoutParams(-1,0,1));
        contactsAdapter=new ContactsAdapter();
        phonebook.setAdapter(contactsAdapter);
        phonebook.setOnItemClickListener((parent,view,position,id)->{
            PhoneBook.Contact contact=contactsAdapter.getItem(position);
            if(contact.numbers.size()==1)selectNumber(contact.numbers.get(0));
            else MysticActions.show(this,contact.name,contact.numbers.toArray(new String[0]),null,
                index->selectNumber(contact.numbers.get(index)));
        });
        search.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence value,int start,int count,int after){}
            public void afterTextChanged(android.text.Editable value){}
            public void onTextChanged(CharSequence value,int start,int before,int count){contactsAdapter.refresh();}
        });
        LinearLayout dock=new LinearLayout(this);
        dock.setOrientation(LinearLayout.VERTICAL);
        dock.setBackground(MysticUi.card(this,0xFF211D30,22));
        dock.setPadding(dp(12),dp(4),dp(12),dp(6));
        page.addView(dock,new LinearLayout.LayoutParams(-1,-2));
        LinearLayout entry=new LinearLayout(this);
        entry.setGravity(android.view.Gravity.CENTER_VERTICAL);
        dock.addView(entry);
        toggle=new Button(this);
        MysticUi.button(toggle,false);
        toggle.setOnClickListener(v->setExpanded(keypadScroll.getVisibility()!=android.view.View.VISIBLE));
        entry.addView(toggle,new LinearLayout.LayoutParams(dp(52),dp(48)));
        LinearLayout dialCard=new LinearLayout(this);
        dialCard.setOrientation(LinearLayout.VERTICAL);
        number=new EditText(this);number.setHint("Введите номер");number.setTextColor(MysticUi.INK);number.setHintTextColor(MysticUi.MUTED);
        number.setBackgroundColor(android.graphics.Color.TRANSPARENT);number.setShowSoftInputOnFocus(false);number.setTextSize(23);number.setGravity(android.view.Gravity.CENTER);number.setSingleLine(true);
        number.setInputType(android.text.InputType.TYPE_CLASS_PHONE);number.setSelectAllOnFocus(false);
        number.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(24)});
        number.setContentDescription("Номер телефона");entry.addView(number,new LinearLayout.LayoutParams(0,-2,1));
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
            cell.height=MysticUi.dp(this,48);int margin=MysticUi.dp(this,4);cell.setMargins(margin,margin,margin,margin);keypad.addView(b,cell);
        }
        dialCard.addView(keypad,new LinearLayout.LayoutParams(-1,-2));
        Button dial=new Button(this);dial.setText("Позвонить");MysticUi.button(dial,true);dial.setOnClickListener(v->confirmCall());
        LinearLayout.LayoutParams dialParams=new LinearLayout.LayoutParams(-1,-2);dialParams.topMargin=MysticUi.dp(this,12);dialCard.addView(dial,dialParams);
        keypadScroll=new ScrollView(this){
            @Override protected void onMeasure(int width,int height){
                int usable=page.getHeight()-page.getPaddingTop()-page.getPaddingBottom();
                if(usable<=0)usable=dp(getResources().getConfiguration().screenHeightDp);
                int max=Math.max(dp(56),usable/2);
                super.onMeasure(width,MeasureSpec.makeMeasureSpec(max,MeasureSpec.AT_MOST));
            }
        };
        keypadScroll.addView(dialCard);
        dock.addView(keypadScroll);
        setExpanded(state==null?getResources().getConfiguration().screenHeightDp>=520:state.getBoolean("expanded"));
        if(state!=null){number.setText(state.getString("number"));search.setText(state.getString("search"));pendingNumber=state.getString("pending");}
        search.setOnFocusChangeListener((v,focused)->{if(focused)setExpanded(false);});
        MysticUi.safeInsets(page,0);
        setContentView(page);
    }
    private int dp(int value){return MysticUi.dp(this,value);}
    private void setExpanded(boolean expanded){
        keypadScroll.setVisibility(expanded?android.view.View.VISIBLE:android.view.View.GONE);
        toggle.setText(expanded?"⌄":"⠿");
        toggle.setContentDescription(expanded?"Свернуть набор номера":"Открыть набор номера");
        if(expanded && search.hasFocus()){
            search.clearFocus();
            getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(search.getWindowToken(),0);
        }
    }
    private void selectNumber(String target){
        number.setText(target);
        number.setSelection(number.length());
        setExpanded(true);
    }
    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        state.putString("number",number.getText().toString());
        state.putString("search",search.getText().toString());
        state.putBoolean("expanded",keypadScroll.getVisibility()==android.view.View.VISIBLE);
        state.putString("pending",pendingNumber);
    }
    @Override protected void onResume(){
        super.onResume();
        PhoneBook.refresh(this,(contacts,available)->{
            if(isDestroyed() || isFinishing())return;
            all=available?contacts:new java.util.ArrayList<>();
            contactsAdapter.refresh();
            status.setText(available?String.valueOf(all.size()):"Нет доступа");
        });
    }
    private final class ContactsAdapter extends BaseAdapter {
        private final java.util.ArrayList<PhoneBook.Contact> visible=new java.util.ArrayList<>();
        void refresh(){
            String query=search.getText().toString().trim().toLowerCase(java.util.Locale.ROOT);
            String numeric=android.telephony.PhoneNumberUtils.stripSeparators(query);
            visible.clear();
            for(PhoneBook.Contact contact:all){
                if(contact.name.toLowerCase(java.util.Locale.ROOT).contains(query)
                    || (!numeric.isEmpty() && contact.numbers.stream().anyMatch(n->n.contains(numeric))))visible.add(contact);
            }
            notifyDataSetChanged();
        }
        public int getCount(){return visible.size();}
        public PhoneBook.Contact getItem(int position){return visible.get(position);}
        public long getItemId(int position){return position;}
        public android.view.View getView(int position,android.view.View recycled,android.view.ViewGroup parent){
            TextView label=recycled==null?new TextView(PhoneActivity.this):(TextView)recycled;
            PhoneBook.Contact contact=getItem(position);
            MysticUi.title(label,contact.name,16);
            label.setSingleLine(true);
            label.setEllipsize(android.text.TextUtils.TruncateAt.END);
            label.setGravity(android.view.Gravity.CENTER_VERTICAL);
            label.setMinHeight(dp(48));
            label.setPadding(dp(10),0,dp(10),0);
            label.setContentDescription(contact.name+(contact.numbers.size()>1?", выбрать номер":""));
            return label;
        }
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
