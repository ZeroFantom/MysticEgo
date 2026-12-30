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


/** Local phonebook. The optional profile bridge receives only Audit identifiers. */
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
    private AlertDialog card;
    private String pendingNumber;
    private static final String LINKS=PhoneBook.LINKS;
    private static final long PROFILE_TTL_MS=45_000;
    private final android.os.Handler expiry=new android.os.Handler(android.os.Looper.getMainLooper());
    private String verifiedOwner;
    private PhoneBook.Contact selected;
    private Runnable expireVisible;
    private ContactPhotos photos;
    private AuditCardBridge bridge;
    private AlertDialog picker;
    private final java.util.Map<PhoneBook.Contact,AuditCardBridge.Peer> verified=new java.util.IdentityHashMap<>();
    static boolean validNumber(String value){
        return PhoneContactCard.validNumber(value);
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        photos=new ContactPhotos(this);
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
            BuildConfig.DEBUG?
                new String[]{"Добавить введённый номер в контакты","Входящие звонки","Написать SMS"}:
                new String[]{"Добавить введённый номер в контакты","Приложения по умолчанию","Написать SMS"},
            new String[]{"＋","⚙","✉"},index->{
                Intent action=new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS);
                if(index==1&&BuildConfig.DEBUG)
                    action=new Intent().setClassName(this,"ru.isdarkline.mysticego.DialerLabActivity");
                if(index==2){
                    String target=android.telephony.PhoneNumberUtils.stripSeparators(number.getText().toString());
                    if(!validNumber(target)){number.setError("Введите номер");return;}
                    action=new Intent(this,SmsActivity.class).putExtra("number",target);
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
        search.setBackground(MysticUi.card(this,MysticUi.SURFACE,28));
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
        phonebook.setOnItemClickListener((parent,view,position,id)->showContact(contactsAdapter.getItem(position)));
        search.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence value,int start,int count,int after){}
            public void afterTextChanged(android.text.Editable value){}
            public void onTextChanged(CharSequence value,int start,int before,int count){contactsAdapter.refresh();}
        });
        LinearLayout dock=new LinearLayout(this);
        dock.setOrientation(LinearLayout.VERTICAL);
        dock.setBackground(MysticUi.card(this,MysticUi.SURFACE,30));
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
            String key=keys[i];Button b=new Button(this);b.setText(key);MysticUi.button(b,false);b.setTextSize(26);
            b.setContentDescription(key.equals("⌫")?"Удалить последнюю цифру":key.equals("+")?"Плюс":key);
            b.setOnClickListener(v->{
                String value=number.getText().toString();
                if(key.equals("⌫")){if(!value.isEmpty())number.setText(value.substring(0,value.length()-1));}
                else if(value.length()<21&&(!key.equals("+")||value.isEmpty()))number.append(key);
                number.setSelection(number.length());
            });
            GridLayout.LayoutParams cell=new GridLayout.LayoutParams(GridLayout.spec(i/3),GridLayout.spec(i%3,1f));cell.width=0;cell.height=-2;
            b.setBackground(MysticUi.ripple(this,android.graphics.Color.TRANSPARENT,28));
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
    private boolean checkContacts(){
        if(PhoneBook.canRead(this))return true;
        if(card!=null)card.dismiss();
        photos.clear();clearProfiles();
        getSharedPreferences(LINKS,MODE_PRIVATE).edit().clear().apply();
        all.clear();
        contactsAdapter.refresh();
        status.setText("Нет доступа");
        return false;
    }

    private final class Entry extends LinearLayout {
        final ContactPortrait portrait;
        final TextView label,detail;
        Entry(){
            super(PhoneActivity.this);
            setOrientation(HORIZONTAL);setGravity(android.view.Gravity.CENTER_VERTICAL);
            setMinimumHeight(dp(72));setPadding(dp(6),dp(8),dp(10),dp(8));
            portrait=new ContactPortrait(getContext(),false);
            addView(portrait,new LayoutParams(dp(47),dp(47)));
            LinearLayout lines=new LinearLayout(getContext());
            lines.setOrientation(VERTICAL);lines.setPadding(dp(14),0,dp(8),0);
            label=new TextView(getContext());MysticUi.title(label,"",16);
            detail=new TextView(getContext());MysticUi.body(detail,"");detail.setTextSize(13);
            for(TextView field:new TextView[]{label,detail}){
                field.setSingleLine(true);field.setEllipsize(android.text.TextUtils.TruncateAt.END);
                lines.addView(field);
            }
            addView(lines,new LayoutParams(0,-2,1));
            TextView next=new TextView(getContext());MysticUi.body(next,"›");next.setTextSize(24);
            next.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);addView(next);
        }
        void bind(PhoneBook.Contact contact){
            label.setText(contact.name);
            AuditCardBridge.Peer profile=verified.get(contact);
            portrait.bind(contact,photos,profile);
            String summary=profile!=null?"Audit · "+profile.name:
                contact.numbers.size()==1?contact.numbers.values().iterator().next():"Номеров: "+contact.numbers.size();
            detail.setText(summary);
            setContentDescription(contact.name+", "+summary+", открыть карточку");
        }
    }

    private void showContact(PhoneBook.Contact contact){
        if(!checkContacts())return;
        if(card!=null)card.dismiss();
        selected=contact;
        expireVisible=null;
        forget(contact);
        ScrollView scroll=new ScrollView(this);
        LinearLayout content=new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16),dp(10),dp(16),dp(14));
        content.setBackground(MysticUi.card(this,0xff211d30,28));
        scroll.addView(content);
        android.view.View grip=new android.view.View(this);
        grip.setBackground(MysticUi.card(this,0xff766986,3));
        LinearLayout.LayoutParams gripParams=new LinearLayout.LayoutParams(dp(36),dp(4));
        gripParams.gravity=android.view.Gravity.CENTER_HORIZONTAL;
        content.addView(grip,gripParams);
        ContactPortrait.Sky sky=new ContactPortrait.Sky(this);
        ContactPortrait portrait=new ContactPortrait(this,true);
        portrait.bind(contact,photos,null);
        sky.addView(portrait,new FrameLayout.LayoutParams(dp(100),dp(100),android.view.Gravity.CENTER));
        content.addView(sky,new LinearLayout.LayoutParams(-1,dp(124)));
        TextView heading=new TextView(this);
        MysticUi.title(heading,contact.name,24);
        heading.setGravity(android.view.Gravity.CENTER);
        heading.setPadding(dp(12),0,dp(12),dp(5));
        content.addView(heading);
        TextView identity=new TextView(this);
        MysticUi.body(identity,"Контакт телефона");
        identity.setGravity(android.view.Gravity.CENTER);
        identity.setTextSize(13);
        identity.setTextColor(0xffdccbff);
        identity.setPadding(dp(12),dp(5),dp(12),dp(5));
        identity.setBackground(MysticUi.card(this,0xff372c50,20));
        LinearLayout.LayoutParams chip=new LinearLayout.LayoutParams(-2,-2);
        chip.gravity=android.view.Gravity.CENTER_HORIZONTAL;
        chip.bottomMargin=dp(17);
        content.addView(identity,chip);

        LinearLayout numbers=new LinearLayout(this);
        numbers.setOrientation(LinearLayout.VERTICAL);
        numbers.setBackground(MysticUi.card(this,0xff2e293f,20));
        content.addView(numbers);
        for(java.util.Map.Entry<String,String> entry:contact.numbers.entrySet()){
            String target=entry.getKey(),type=entry.getValue();
            if(numbers.getChildCount()>0){
                android.view.View line=new android.view.View(this);
                line.setBackgroundColor(0xff4b415e);
                LinearLayout.LayoutParams divider=new LinearLayout.LayoutParams(-1,1);
                divider.setMargins(dp(62),0,dp(18),0);
                numbers.addView(line,divider);
            }
            LinearLayout row=new LinearLayout(this);
            row.setGravity(android.view.Gravity.CENTER_VERTICAL);
            row.setPadding(dp(12),dp(11),dp(14),dp(11));
            row.setBackground(MysticUi.ripple(this,android.graphics.Color.TRANSPARENT,20));
            ImageView icon=new ImageView(this);
            icon.setImageResource(R.drawable.nav_phone);icon.setColorFilter(0xffdbccff);
            icon.setBackground(MysticUi.card(this,0xff453861,24));
            icon.setPadding(dp(9),dp(9),dp(9),dp(9));
            row.addView(icon,new LinearLayout.LayoutParams(dp(38),dp(38)));
            LinearLayout lines=new LinearLayout(this);
            lines.setOrientation(LinearLayout.VERTICAL);lines.setPadding(dp(12),0,dp(4),0);
            TextView label=new TextView(this);
            MysticUi.body(label,type);label.setTextSize(13);
            lines.addView(label);
            TextView value=new TextView(this);
            MysticUi.title(value,target,18);
            value.setTextDirection(android.view.View.TEXT_DIRECTION_LTR);
            lines.addView(value);
            row.addView(lines,new LinearLayout.LayoutParams(0,-2,1));
            TextView next=new TextView(this);MysticUi.body(next,"›");next.setTextSize(24);row.addView(next);
            row.setFocusable(true);
            row.setContentDescription(type+", "+target+". Подставить в поле набора");
            row.setOnClickListener(v->{
                if(!checkContacts()||!validNumber(target))return;
                card.dismiss();selectNumber(target);
            });
            numbers.addView(row,new LinearLayout.LayoutParams(-1,-2));
        }
        TextView hint=new TextView(this);
        MysticUi.body(hint,"Нажмите на номер для подстановки в поле набора");
        hint.setTextSize(12);hint.setGravity(android.view.Gravity.CENTER);
        hint.setPadding(dp(4),dp(10),dp(4),dp(12));content.addView(hint);
        Button link=new Button(this);
        MysticUi.button(link,true);link.setText("Связать с Audit");
        content.addView(link,new LinearLayout.LayoutParams(-1,-2));
        link.setVisibility(contact.lookup!=null&&bridge!=null&&bridge.available()?android.view.View.VISIBLE:android.view.View.GONE);
        if(contact.lookup!=null){
            Button open=new Button(this);
            MysticUi.button(open,false);
            open.setText("Открыть в контактах");
            open.setOnClickListener(v->{
                if(!checkContacts())return;
                try{startActivity(new Intent(Intent.ACTION_VIEW,contact.lookup));}
                catch(android.content.ActivityNotFoundException|SecurityException ex){
                    Toast.makeText(this,"Системная карточка недоступна",Toast.LENGTH_SHORT).show();
                }
            });
            content.addView(open,new LinearLayout.LayoutParams(-1,-2));
        }
        Button close=new Button(this);
        MysticUi.button(close,false);
        close.setText("Закрыть");
        close.setOnClickListener(v->card.dismiss());
        content.addView(close,new LinearLayout.LayoutParams(-1,-2));
        AlertDialog sheet=new AlertDialog.Builder(this).setView(scroll).create();
        card=sheet;
        sheet.setOnDismissListener(dialog->{
            if(dialog==card){
                card=null;
                selected=null;
                expireVisible=null;
                if(bridge!=null)bridge.cancel();
                if(picker!=null){picker.dismiss();picker=null;}
            }
        });
        MysticUi.sheet(sheet);
        if(link.getVisibility()==android.view.View.VISIBLE){
            link.setOnClickListener(v->loadAccount(contact,sheet,portrait,identity,link,true));
            String prefix=ContactLinkKey.prefix(MobileRoutes.ORIGIN,contact.lookup.toString());
            if(getSharedPreferences(LINKS,MODE_PRIVATE).getAll().keySet().stream().anyMatch(k->k.startsWith(prefix)))
                loadAccount(contact,sheet,portrait,identity,link,false);
        }
    }

    private boolean active(AlertDialog sheet){
        return card==sheet&&sheet.isShowing()&&!isFinishing()&&!isDestroyed()&&checkContacts();
    }

    private void loadAccount(PhoneBook.Contact contact,AlertDialog sheet,ContactPortrait portrait,
                             TextView identity,Button link,boolean choose){
        if(!active(sheet)||bridge==null)return;
        link.setEnabled(false);link.setText("Проверяем Audit…");
        // An automatic check asks only for the current local WebView account.
        // An explicit choice by the user is required to fetch the picker.
        java.util.function.Consumer<AuditCardBridge.Reply> callback=reply->{
            if(!active(sheet))return;
            link.setEnabled(true);link.setText("Связать с Audit");
            if(reply==null){
                identity.setText("Контакт телефона · Audit недоступен");
                return;
            }
            if(!reply.owner.equals(verifiedOwner)){
                clearProfiles();
                verifiedOwner=reply.owner;
            }
            String key=ContactLinkKey.scoped(MobileRoutes.ORIGIN,contact.lookup.toString(),reply.owner);
            android.content.SharedPreferences store=getSharedPreferences(LINKS,MODE_PRIVATE);
            String saved=store.getString(key,null);
            if(saved!=null){
                link.setText("Отвязать от Audit");
                link.setOnClickListener(v->{
                    store.edit().remove(key).apply();forget(contact);showContact(contact);
                });
                // The picker is capped. Detail independently rechecks friendship for any saved ID.
                loadProfile(contact,sheet,portrait,identity,link,key,reply.owner,saved,false);
                return;
            }
            if(!choose)return;
            if(reply.people.isEmpty()){
                identity.setText("Нет подтверждённых контактов Audit");return;
            }
            java.util.ArrayList<AuditCardBridge.Peer> people=new java.util.ArrayList<>(reply.people.values());
            String[] labels=new String[people.size()];
            for(int i=0;i<people.size();i++){
                AuditCardBridge.Peer person=people.get(i);
                labels[i]=person.name+" · "+person.id.substring(0,8);
            }
            picker=new AlertDialog.Builder(this).setTitle("Контакты Audit")
                .setItems(labels,(d,index)->{
                    if(!active(sheet))return;
                    AuditCardBridge.Peer person=people.get(index);
                    picker=new AlertDialog.Builder(this).setTitle("Связать с профилем «"+person.name+"»?")
                        .setMessage("Привязка сохранится только на этом телефоне. Номер не передаётся в Audit. Выбор профиля не подтверждает владельца номера.")
                        .setPositiveButton("Связать",(confirm,which)->{
                            if(active(sheet))loadProfile(contact,sheet,portrait,identity,link,key,reply.owner,person.id,true);
                        }).setNegativeButton("Отмена",null).show();
                }).setNegativeButton("Отмена",null).show();
        };
        if(choose)bridge.list(callback);else bridge.owner(callback);
    }

    private void clearProfiles(){
        expiry.removeCallbacksAndMessages(null);
        verifiedOwner=null;
        verified.clear();
        contactsAdapter.notifyDataSetChanged();
    }
    private void forget(PhoneBook.Contact contact){
        expiry.removeCallbacksAndMessages(contact);
        if(verified.remove(contact)!=null)contactsAdapter.notifyDataSetChanged();
    }
    private void expire(PhoneBook.Contact contact){
        forget(contact);
        if(selected==contact&&expireVisible!=null)expireVisible.run();
    }

    private void loadProfile(PhoneBook.Contact contact,AlertDialog sheet,ContactPortrait portrait,
                             TextView identity,Button link,String key,String owner,String id,boolean remember){
        link.setEnabled(false);
        bridge.detail(owner,id,reply->{
            if(!active(sheet))return;
            link.setEnabled(true);
            AuditCardBridge.Peer peer=reply==null?null:reply.people.get(id);
            if(peer==null){
                forget(contact);portrait.bind(contact,photos,null);
                identity.setText("Профиль Audit недоступен");return;
            }
            if(remember)getSharedPreferences(LINKS,MODE_PRIVATE).edit().putString(key,id).apply();
            verified.put(contact,peer);contactsAdapter.notifyDataSetChanged();
            portrait.bind(contact,photos,peer);
            identity.setText("Audit · "+peer.name+(peer.rank.isEmpty()?"":"   ✦   Ранг "+peer.rank));
            link.setText("Отвязать от Audit");
            link.setOnClickListener(v->{
                getSharedPreferences(LINKS,MODE_PRIVATE).edit().remove(key).apply();
                forget(contact);showContact(contact);
            });
            // No polling or retained sheet after dismissal. A fresh read requires user action.
            expireVisible=()->{
                if(!active(sheet))return;
                portrait.bind(contact,photos,null);
                identity.setText("Контакт телефона");
                link.setText("Обновить профиль Audit");
                link.setOnClickListener(v->loadAccount(contact,sheet,portrait,identity,link,true));
            };
            expiry.postAtTime(()->expire(contact),contact,android.os.SystemClock.uptimeMillis()+PROFILE_TTL_MS);
        });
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
        bridge=AuditCardBridge.current();
        if(bridge!=null)bridge.watch(()->{
            if(card!=null)card.dismiss();
            clearProfiles();
        });
        checkContacts();
        PhoneBook.refresh(this,(contacts,available)->{
            if(isDestroyed() || isFinishing())return;
            all=available?contacts:new java.util.ArrayList<>();
            contactsAdapter.refresh();
            status.setText(available?String.valueOf(all.size()):"Нет доступа");
        });
    }
    @Override protected void onStop(){
        if(card!=null)card.dismiss();
        if(bridge!=null){bridge.watch(null);bridge.cancel();bridge=null;}
        clearProfiles();photos.clear();
        super.onStop();
    }
    private final class ContactsAdapter extends BaseAdapter {
        private final java.util.ArrayList<PhoneBook.Contact> visible=new java.util.ArrayList<>();
        void refresh(){
            String query=search.getText().toString().trim().toLowerCase(java.util.Locale.ROOT);
            String numeric=android.telephony.PhoneNumberUtils.stripSeparators(query);
            visible.clear();
            for(PhoneBook.Contact contact:all){
                if(contact.name.toLowerCase(java.util.Locale.ROOT).contains(query)
                    || (!numeric.isEmpty() && contact.numbers.keySet().stream().anyMatch(n->n.contains(numeric))))visible.add(contact);
            }
            notifyDataSetChanged();
        }
        public int getCount(){return visible.size();}
        public PhoneBook.Contact getItem(int position){return visible.get(position);}
        public long getItemId(int position){return position;}
        public android.view.View getView(int position,android.view.View recycled,android.view.ViewGroup parent){
            Entry row=recycled instanceof Entry?(Entry)recycled:new Entry();
            row.bind(getItem(position));
            return row;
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
