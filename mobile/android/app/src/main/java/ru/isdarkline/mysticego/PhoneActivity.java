package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.telecom.TelecomManager;
import android.view.Gravity;
import android.view.View;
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
    private ImageButton toggle;
    private Button dial;
    private PhoneUi ui;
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
        ui=new PhoneUi(this);
        ui.window(this);
        android.content.res.Configuration config=getResources().getConfiguration();
        boolean split=PhoneUi.twoColumns(config.screenWidthDp,config.screenHeightDp);
        int pad=dp(split?12:16);
        LinearLayout page=new LinearLayout(this);
        page.setOrientation(split?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        page.setGravity(split?Gravity.CENTER_VERTICAL:Gravity.TOP);
        page.setBackground(ui.gradient(false));
        page.setFocusableInTouchMode(true);
        LinearLayout directory=new LinearLayout(this);
        directory.setOrientation(LinearLayout.VERTICAL);
        page.addView(directory,split?new LinearLayout.LayoutParams(0,-1,1):new LinearLayout.LayoutParams(-1,0,1));

        LinearLayout header=new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(pad,dp(8),pad,0);
        directory.addView(header);
        TextView title=new TextView(this);
        ui.label(title,getString(R.string.phone_contacts),split?22:26,true);
        title.setMaxLines(2);
        header.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        status=new TextView(this);
        ui.label(status,"",14,false);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        ImageButton options=new ImageButton(this);
        options.setImageDrawable(ui.icon(R.drawable.nav_menu,ui.ink));
        options.setBackground(ui.touch(ui.surface,ui.line,20));
        options.setContentDescription(getString(R.string.phone_options));
        LinearLayout.LayoutParams menuParams=new LinearLayout.LayoutParams(dp(48),dp(48));
        menuParams.setMarginStart(dp(8));
        header.addView(options,menuParams);
        options.setOnClickListener(v->MysticActions.show(this,getString(R.string.phone_title),
            BuildConfig.DEBUG?
                new String[]{getString(R.string.phone_add),getString(R.string.phone_incoming),getString(R.string.phone_sms)}:
                new String[]{getString(R.string.phone_add),getString(R.string.phone_default_apps),getString(R.string.phone_sms)},
            new int[]{R.drawable.action_new,R.drawable.action_sliders,R.drawable.action_mail},index->{
                Intent action=new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS);
                if(index==1&&BuildConfig.DEBUG)
                    action=new Intent().setClassName(this,"ru.isdarkline.mysticego.DialerLabActivity");
                if(index==2){
                    String target=android.telephony.PhoneNumberUtils.stripSeparators(number.getText().toString());
                    if(!validNumber(target)){number.setError(getString(R.string.phone_enter));return;}
                    action=new Intent(this,SmsActivity.class).putExtra("number",target);
                }
                if(index==0){
                    String target=android.telephony.PhoneNumberUtils.stripSeparators(number.getText().toString());
                    if(!validNumber(target)){number.setError(getString(R.string.phone_enter));return;}
                    action=new Intent(Intent.ACTION_INSERT,ContactsContract.Contacts.CONTENT_URI)
                        .putExtra(ContactsContract.Intents.Insert.PHONE,target);
                }
                try{startActivity(action);}catch(android.content.ActivityNotFoundException ex){status.setText(getString(R.string.phone_unavailable));}
            }));

        search=new EditText(this);
        search.setSingleLine(true);
        search.setTextSize(16);
        search.setHint(getString(R.string.phone_search));
        ui.field(search);
        search.setCompoundDrawablePadding(dp(10));
        search.setCompoundDrawablesRelativeWithIntrinsicBounds(ui.icon(R.drawable.phone_search,ui.accent),null,null,null);
        LinearLayout.LayoutParams searchParams=new LinearLayout.LayoutParams(-1,-2);
        searchParams.setMargins(pad,dp(10),pad,0);
        directory.addView(search,searchParams);
        status.setPadding(pad,dp(6),pad,dp(2));
        directory.addView(status);
        phonebook=new ListView(this);
        phonebook.setPadding(pad,0,pad,0);
        phonebook.setDivider(new android.graphics.drawable.ColorDrawable(ui.line));
        phonebook.setDividerHeight(1);
        phonebook.setSelector(ui.touch(android.graphics.Color.TRANSPARENT,ui.line,16));
        directory.addView(phonebook,new LinearLayout.LayoutParams(-1,0,1));
        TextView empty=new TextView(this);
        ui.label(empty,getString(R.string.phone_empty),16,false);
        empty.setGravity(Gravity.CENTER);
        empty.setVisibility(View.GONE);
        directory.addView(empty,new LinearLayout.LayoutParams(-1,0,1));
        phonebook.setEmptyView(empty);
        contactsAdapter=new ContactsAdapter();
        phonebook.setAdapter(contactsAdapter);
        phonebook.setOnItemClickListener((parent,view,position,id)->showContact(contactsAdapter.getItem(position)));
        search.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence value,int start,int count,int after){}
            public void afterTextChanged(android.text.Editable value){}
            public void onTextChanged(CharSequence value,int start,int before,int count){contactsAdapter.refresh();}
        });
        // Measure the whole dock against the actual window after insets and rotation.
        // Only the digits scroll. The number and the confirmation action stay in view.
        LinearLayout dock=new LinearLayout(this){
            @Override protected void onMeasure(int width,int height){
                if(MeasureSpec.getMode(height)==MeasureSpec.AT_MOST){
                    int limit=PhoneUi.dockLimit(MeasureSpec.getSize(height),dp(244),split);
                    height=MeasureSpec.makeMeasureSpec(limit,MeasureSpec.AT_MOST);
                }
                super.onMeasure(width,height);
            }
        };
        dock.setOrientation(LinearLayout.VERTICAL);
        dock.setBackground(ui.gradient(true));
        dock.setPadding(dp(12),dp(10),dp(12),dp(10));
        LinearLayout.LayoutParams dockParams=split?new LinearLayout.LayoutParams(0,-2,1)
                :new LinearLayout.LayoutParams(-1,-2);
        dockParams.setMargins(dp(10),dp(6),dp(10),dp(10));
        page.addView(dock,dockParams);
        LinearLayout entry=new LinearLayout(this);
        entry.setGravity(Gravity.CENTER_VERTICAL);
        dock.addView(entry);
        toggle=new ImageButton(this);
        toggle.setBackground(ui.touch(ui.surface,ui.line,18));
        toggle.setOnClickListener(v->setExpanded(keypadScroll.getVisibility()!=android.view.View.VISIBLE));
        entry.addView(toggle,new LinearLayout.LayoutParams(dp(52),dp(52)));
        LinearLayout dialCard=new LinearLayout(this);
        dialCard.setOrientation(LinearLayout.VERTICAL);
        number=new EditText(this);
        number.setHint(split||config.fontScale>=1.35f?R.string.phone_short_number:R.string.phone_enter);
        ui.field(number);
        number.setShowSoftInputOnFocus(false);
        number.setTextSize(20);
        number.setGravity(Gravity.CENTER);
        number.setTextDirection(View.TEXT_DIRECTION_LTR);
        number.setSingleLine(true);
        number.setInputType(android.text.InputType.TYPE_CLASS_PHONE);number.setSelectAllOnFocus(false);
        number.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(24)});
        number.setContentDescription(getString(R.string.phone_number));
        LinearLayout.LayoutParams numberParams=new LinearLayout.LayoutParams(0,-2,1);
        numberParams.setMarginStart(dp(8));
        entry.addView(number,numberParams);
        if(Intent.ACTION_DIAL.equals(getIntent().getAction())&&getIntent().getData()!=null&&"tel".equals(getIntent().getData().getScheme())){
            String proposed=getIntent().getData().getSchemeSpecificPart();if(validNumber(proposed))number.setText(proposed);
        }
        GridLayout keypad=new GridLayout(this);keypad.setColumnCount(3);
        String[] keys={"1","2","3","4","5","6","7","8","9","+","0","⌫"};
        for(int i=0;i<keys.length;i++){
            String key=keys[i];Button b=new Button(this);b.setText(key);ui.button(b,false);b.setTextSize(24);
            b.setContentDescription(key.equals("⌫")?getString(R.string.phone_backspace):key.equals("+")?getString(R.string.phone_plus):key);
            b.setOnClickListener(v->{
                String value=number.getText().toString();
                if(key.equals("⌫")){if(!value.isEmpty())number.setText(value.substring(0,value.length()-1));}
                else if(value.length()<21&&(!key.equals("+")||value.isEmpty()))number.append(key);
                number.setSelection(number.length());
            });
            GridLayout.LayoutParams cell=new GridLayout.LayoutParams(GridLayout.spec(i/3),GridLayout.spec(i%3,1f));cell.width=0;cell.height=-2;
            b.setBackground(ui.touch(ui.surface,ui.line,20));
            b.setPadding(dp(4),dp(4),dp(4),dp(4));
            int margin=dp(3);
            cell.setMargins(margin,margin,margin,margin);
            keypad.addView(b,cell);
        }
        dialCard.addView(keypad,new LinearLayout.LayoutParams(-1,-2));
        dial=new Button(this);
        dial.setText(getString(R.string.phone_dial));
        ui.callAction(dial,true,false);
        dial.setOnClickListener(v->confirmCall());
        LinearLayout.LayoutParams dialParams=new LinearLayout.LayoutParams(-1,-2);
        dialParams.topMargin=dp(8);
        keypadScroll=new ScrollView(this);
        keypadScroll.setPadding(0,dp(6),0,0);
        keypadScroll.addView(dialCard);
        dock.addView(keypadScroll,new LinearLayout.LayoutParams(-1,-2,1));
        dock.addView(dial,dialParams);
        setExpanded(state==null?(split||config.screenHeightDp>=520):state.getBoolean("expanded"));
        if(state!=null){number.setText(state.getString("number"));search.setText(state.getString("search"));pendingNumber=state.getString("pending");}
        search.setOnFocusChangeListener((v,focused)->{if(focused)setExpanded(false);});
        MysticUi.safeInsets(page,0);
        setContentView(page);
    }
    private int dp(int value){return MysticUi.dp(this,value);}
    private void setExpanded(boolean expanded){
        boolean opening=expanded&&keypadScroll.getVisibility()!=View.VISIBLE;
        keypadScroll.setVisibility(expanded?View.VISIBLE:View.GONE);
        dial.setVisibility(expanded?View.VISIBLE:View.GONE);
        toggle.setImageDrawable(ui.icon(expanded?R.drawable.phone_collapse:R.drawable.phone_pad,ui.accent));
        toggle.setContentDescription(expanded?getString(R.string.phone_collapse):getString(R.string.phone_expand));
        if(opening&&keypadScroll.isAttachedToWindow())MysticUi.appear(keypadScroll);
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
        status.setText(getString(R.string.phone_denied));
        return false;
    }

    private final class Entry extends LinearLayout {
        final ContactPortrait portrait;
        final TextView label,detail;
        Entry(){
            super(PhoneActivity.this);
            setOrientation(HORIZONTAL);setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(dp(78));setPadding(dp(6),dp(8),dp(10),dp(8));
            portrait=new ContactPortrait(getContext(),false);
            addView(portrait,new LayoutParams(dp(50),dp(50)));
            LinearLayout lines=new LinearLayout(getContext());
            lines.setOrientation(VERTICAL);lines.setPadding(dp(14),0,dp(8),0);
            label=new TextView(getContext());ui.label(label,"",17,true);
            detail=new TextView(getContext());ui.label(detail,"",14,false);
            for(TextView field:new TextView[]{label,detail}){
                field.setSingleLine(true);field.setEllipsize(android.text.TextUtils.TruncateAt.END);
                lines.addView(field);
            }
            addView(lines,new LayoutParams(0,-2,1));
            TextView next=new TextView(getContext());ui.label(next,"›",24,false);
            next.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);addView(next);
        }
        void bind(PhoneBook.Contact contact){
            label.setText(contact.name);
            AuditCardBridge.Peer profile=verified.get(contact);
            portrait.bind(contact,photos,profile);
            String summary=profile!=null?"Audit · "+profile.name:
                contact.numbers.size()==1?contact.numbers.values().iterator().next():getString(R.string.phone_count,contact.numbers.size());
            detail.setText(summary);
            setContentDescription(getString(R.string.phone_open_card,contact.name,summary));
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
        content.setBackground(ui.gradient(true));
        scroll.addView(content);
        android.view.View grip=new android.view.View(this);
        grip.setBackground(MysticUi.card(this,ui.line,3));
        LinearLayout.LayoutParams gripParams=new LinearLayout.LayoutParams(dp(36),dp(4));
        gripParams.gravity=android.view.Gravity.CENTER_HORIZONTAL;
        content.addView(grip,gripParams);
        ContactPortrait.Sky sky=new ContactPortrait.Sky(this);
        ContactPortrait portrait=new ContactPortrait(this,true);
        portrait.bind(contact,photos,null);
        sky.addView(portrait,new FrameLayout.LayoutParams(dp(100),dp(100),android.view.Gravity.CENTER));
        content.addView(sky,new LinearLayout.LayoutParams(-1,dp(124)));
        TextView heading=new TextView(this);
        ui.label(heading,contact.name,24,true);
        heading.setGravity(android.view.Gravity.CENTER);
        heading.setPadding(dp(12),0,dp(12),dp(5));
        content.addView(heading);
        TextView identity=new TextView(this);
        ui.label(identity,getString(R.string.phone_local),15,false);
        identity.setGravity(android.view.Gravity.CENTER);
        identity.setTextColor(ui.accent);
        identity.setPadding(dp(12),dp(5),dp(12),dp(5));
        identity.setBackground(MysticUi.card(this,ui.raised,20));
        LinearLayout.LayoutParams chip=new LinearLayout.LayoutParams(-2,-2);
        chip.gravity=android.view.Gravity.CENTER_HORIZONTAL;
        chip.bottomMargin=dp(17);
        content.addView(identity,chip);

        LinearLayout numbers=new LinearLayout(this);
        numbers.setOrientation(LinearLayout.VERTICAL);
        numbers.setBackground(MysticUi.card(this,ui.surface,20));
        content.addView(numbers);
        for(java.util.Map.Entry<String,String> entry:contact.numbers.entrySet()){
            String target=entry.getKey(),type=entry.getValue();
            if(numbers.getChildCount()>0){
                android.view.View line=new android.view.View(this);
                line.setBackgroundColor(ui.line);
                LinearLayout.LayoutParams divider=new LinearLayout.LayoutParams(-1,1);
                divider.setMargins(dp(62),0,dp(18),0);
                numbers.addView(line,divider);
            }
            LinearLayout row=new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(12),dp(11),dp(14),dp(11));
            row.setBackground(ui.touch(android.graphics.Color.TRANSPARENT,android.graphics.Color.TRANSPARENT,20));
            ImageView icon=new ImageView(this);
            icon.setImageResource(R.drawable.nav_phone);icon.setColorFilter(ui.accent);
            icon.setBackground(MysticUi.card(this,ui.raised,24));
            icon.setPadding(dp(9),dp(9),dp(9),dp(9));
            row.addView(icon,new LinearLayout.LayoutParams(dp(38),dp(38)));
            LinearLayout lines=new LinearLayout(this);
            lines.setOrientation(LinearLayout.VERTICAL);lines.setPadding(dp(12),0,dp(4),0);
            TextView label=new TextView(this);
            ui.label(label,type,14,false);
            lines.addView(label);
            TextView value=new TextView(this);
            ui.label(value,target,19,true);
            value.setTextDirection(android.view.View.TEXT_DIRECTION_LTR);
            lines.addView(value);
            row.addView(lines,new LinearLayout.LayoutParams(0,-2,1));
            TextView next=new TextView(this);ui.label(next,"›",24,false);row.addView(next);
            row.setFocusable(true);
            row.setContentDescription(getString(R.string.phone_insert,type,target));
            row.setOnClickListener(v->{
                if(!checkContacts()||!validNumber(target))return;
                card.dismiss();selectNumber(target);
            });
            numbers.addView(row,new LinearLayout.LayoutParams(-1,-2));
        }
        TextView hint=new TextView(this);
        ui.label(hint,getString(R.string.phone_insert_hint),14,false);
        hint.setGravity(android.view.Gravity.CENTER);
        hint.setPadding(dp(4),dp(10),dp(4),dp(12));content.addView(hint);
        Button link=new Button(this);
        ui.button(link,true);link.setText(getString(R.string.phone_link));
        content.addView(link,actionRow());
        link.setVisibility(contact.lookup!=null&&bridge!=null&&bridge.available()?android.view.View.VISIBLE:android.view.View.GONE);
        if(contact.lookup!=null){
            Button open=new Button(this);
            ui.button(open,false);
            open.setText(getString(R.string.phone_open));
            open.setOnClickListener(v->{
                if(!checkContacts())return;
                try{startActivity(new Intent(Intent.ACTION_VIEW,contact.lookup));}
                catch(android.content.ActivityNotFoundException|SecurityException ex){
                    Toast.makeText(this,getString(R.string.phone_missing),Toast.LENGTH_SHORT).show();
                }
            });
            content.addView(open,actionRow());
        }
        Button close=new Button(this);
        ui.button(close,false);
        close.setText(getString(R.string.phone_close));
        close.setOnClickListener(v->card.dismiss());
        content.addView(close,actionRow());
        AlertDialog sheet=ui.dialog().setView(scroll).create();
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

    private LinearLayout.LayoutParams actionRow(){
        LinearLayout.LayoutParams row=new LinearLayout.LayoutParams(-1,-2);
        row.topMargin=dp(8);
        return row;
    }

    private boolean active(AlertDialog sheet){
        return card==sheet&&sheet.isShowing()&&!isFinishing()&&!isDestroyed()&&checkContacts();
    }

    private void loadAccount(PhoneBook.Contact contact,AlertDialog sheet,ContactPortrait portrait,
                             TextView identity,Button link,boolean choose){
        if(!active(sheet)||bridge==null)return;
        link.setEnabled(false);link.setText(getString(R.string.phone_checking));
        // An automatic check asks only for the current local WebView account.
        // An explicit choice by the user is required to fetch the picker.
        java.util.function.Consumer<AuditCardBridge.Reply> callback=reply->{
            if(!active(sheet))return;
            link.setEnabled(true);link.setText(getString(R.string.phone_link));
            if(reply==null){
                identity.setText(getString(R.string.phone_offline));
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
                link.setText(getString(R.string.phone_unlink));
                link.setOnClickListener(v->{
                    store.edit().remove(key).apply();forget(contact);showContact(contact);
                });
                // The picker is capped. Detail independently rechecks friendship for any saved ID.
                loadProfile(contact,sheet,portrait,identity,link,key,reply.owner,saved,false);
                return;
            }
            if(!choose)return;
            if(reply.people.isEmpty()){
                identity.setText(getString(R.string.phone_no_friends));return;
            }
            java.util.ArrayList<AuditCardBridge.Peer> people=new java.util.ArrayList<>(reply.people.values());
            String[] labels=new String[people.size()];
            for(int i=0;i<people.size();i++){
                AuditCardBridge.Peer person=people.get(i);
                labels[i]=person.name+" · "+person.id.substring(0,8);
            }
            picker=ui.dialog().setTitle(getString(R.string.phone_friends))
                .setItems(labels,(d,index)->{
                    if(!active(sheet))return;
                    AuditCardBridge.Peer person=people.get(index);
                    picker=ui.dialog().setTitle(getString(R.string.phone_confirm_link,person.name))
                        .setMessage(getString(R.string.phone_privacy))
                        .setPositiveButton(getString(R.string.phone_connect),(confirm,which)->{
                            if(active(sheet))loadProfile(contact,sheet,portrait,identity,link,key,reply.owner,person.id,true);
                        }).setNegativeButton(getString(R.string.phone_cancel),null).show();
                }).setNegativeButton(getString(R.string.phone_cancel),null).show();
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
                identity.setText(getString(R.string.phone_unavailable_profile));return;
            }
            if(remember)getSharedPreferences(LINKS,MODE_PRIVATE).edit().putString(key,id).apply();
            verified.put(contact,peer);contactsAdapter.notifyDataSetChanged();
            portrait.bind(contact,photos,peer);
            identity.setText("Audit · "+peer.name+(peer.rank.isEmpty()?"":"   ✦   "+getString(R.string.phone_rank,peer.rank)));
            link.setText(getString(R.string.phone_unlink));
            link.setOnClickListener(v->{
                getSharedPreferences(LINKS,MODE_PRIVATE).edit().remove(key).apply();
                forget(contact);showContact(contact);
            });
            // No polling or retained sheet after dismissal. A fresh read requires user action.
            expireVisible=()->{
                if(!active(sheet))return;
                portrait.bind(contact,photos,null);
                identity.setText(getString(R.string.phone_local));
                link.setText(getString(R.string.phone_refresh));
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
            status.setText(available?getString(R.string.phone_directory_count,all.size()):getString(R.string.phone_denied));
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
        if(!validNumber(target)){number.setError(getString(R.string.phone_invalid));return;}
        ui.dialog().setTitle(getString(R.string.phone_call_number,target))
            .setMessage(getString(R.string.phone_charges))
            .setPositiveButton(getString(R.string.phone_dial),(d,w)->{
                if(checkSelfPermission(Manifest.permission.CALL_PHONE)==PackageManager.PERMISSION_GRANTED)place(target);
                else{pendingNumber=target;requestPermissions(new String[]{Manifest.permission.CALL_PHONE},CALL);}
            }).setNegativeButton(getString(R.string.phone_cancel),null).show();
    }
    private void place(String target){
        if(!validNumber(target)||checkSelfPermission(Manifest.permission.CALL_PHONE)!=PackageManager.PERMISSION_GRANTED)return;
        TelecomManager telecom=getSystemService(TelecomManager.class);
        try{
            if(telecom==null)throw new IllegalStateException();
            telecom.placeCall(Uri.fromParts("tel",target,null),new Bundle());
        }catch(SecurityException|IllegalStateException ex){status.setText(getString(R.string.phone_unavailable_system));}
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==CALL){
            String target=pendingNumber;pendingNumber=null;
            if(target!=null&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED){
                ui.dialog().setTitle(getString(R.string.phone_confirm_number,target)).setPositiveButton(getString(R.string.phone_dial),(d,w)->place(target)).setNegativeButton(getString(R.string.phone_cancel),null).show();
            }
        }
    }
}
