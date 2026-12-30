package ru.isdarkline.mysticego;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.view.Gravity;
import android.widget.*;

/** A SIM call and the offline rehearsal share the same portrait, typography and controls. */
final class CallerCard extends LinearLayout {
    private final TextView title,number,profile;
    private final ContactPortrait portrait;
    private final ContactPhotos photos;
    private final PhoneUi ui;

    private int dp(int size){return MysticUi.dp(getContext(),size);}
    private LayoutParams block(int top){
        LayoutParams p=new LayoutParams(-1,-2);p.topMargin=dp(top);return p;
    }
    private TextView line(String value,int sp,int color){
        TextView text=new TextView(getContext());
        text.setText(value);text.setTextColor(color);text.setTextSize(sp);
        text.setGravity(Gravity.CENTER);
        text.setLineSpacing(dp(2),1f);
        return text;
    }

    CallerCard(Context context,ContactPhotos photos,String state,boolean compact,boolean ringing,
               Runnable accept,Runnable end){
        super(context);
        this.photos=photos;
        ui=new PhoneUi(context);
        Configuration config=getResources().getConfiguration();
        boolean shortCard=compact||config.fontScale>=1.35f||config.screenHeightDp<620;
        boolean wide=shortCard&&config.screenWidthDp>=460;
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER_HORIZONTAL);
        int pad=dp(shortCard?12:22);
        setPadding(pad,pad,pad,pad);
        setBackground(ui.gradient(true));

        LinearLayout identity=new LinearLayout(context);
        identity.setOrientation(wide?HORIZONTAL:VERTICAL);
        identity.setGravity(Gravity.CENTER);
        addView(identity,block(0));
        ContactPortrait.Sky sky=new ContactPortrait.Sky(context,ringing);
        portrait=new ContactPortrait(context,true);
        int size=dp(shortCard?76:134);
        sky.addView(portrait,new FrameLayout.LayoutParams(size,size,Gravity.CENTER));
        identity.addView(sky,new LayoutParams(wide?dp(140):-1,dp(shortCard?104:188)));

        LinearLayout info=new LinearLayout(context);
        info.setOrientation(VERTICAL);
        info.setGravity(Gravity.CENTER_HORIZONTAL);
        identity.addView(info,wide?new LayoutParams(0,-2,1):block(0));
        TextView status=line(state,15,ringing?ui.accent:ui.muted);
        status.setLetterSpacing(.025f);
        status.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        info.addView(status);
        title=line("",shortCard?22:30,ui.ink);
        title.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        title.setMaxLines(2);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        info.addView(title,block(4));
        number=line("",16,ui.muted);
        number.setTextDirection(TEXT_DIRECTION_LTR);info.addView(number,block(3));
        profile=line("",15,ui.accent);
        profile.setBackground(MysticUi.card(context,ui.raised,20));
        profile.setPadding(dp(13),dp(6),dp(13),dp(6));
        profile.setMaxLines(2);profile.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LayoutParams badge=new LayoutParams(-2,-2);badge.topMargin=dp(8);info.addView(profile,badge);

        LinearLayout actions=new LinearLayout(context);
        actions.setGravity(Gravity.CENTER);
        actions.setBaselineAligned(false);
        boolean shortScreen=config.screenHeightDp<540;
        int available=Math.min(config.screenWidthDp,shortScreen?680:460)-(shortScreen?16:32)-(shortCard?24:44);
        boolean separate=end!=null&&accept!=null&&PhoneUi.separateActions(available,config.fontScale);
        if(separate)actions.setOrientation(VERTICAL);
        boolean stacked=!separate&&(!wide||config.fontScale>1.3f);
        if(end!=null)addAction(actions,ringing?R.string.phone_decline:R.string.phone_end,false,stacked,end);
        if(accept!=null)addAction(actions,R.string.phone_answer,true,stacked,accept);
        if(actions.getChildCount()>0)addView(actions,block(shortCard?12:24));
    }

    private void addAction(LinearLayout row,int label,boolean answer,boolean stacked,Runnable run){
        Button button=new Button(getContext());
        ui.callAction(button,answer,stacked);
        button.setText(label);
        button.setOnClickListener(v->run.run());
        boolean separate=row.getOrientation()==VERTICAL;
        LayoutParams cell=separate?block(row.getChildCount()>0?10:0):new LayoutParams(0,-1,1);
        if(!separate&&row.getChildCount()>0)cell.setMarginStart(dp(12));
        row.addView(button,cell);
    }

    void display(PhoneBook.Contact contact,String phone,AuditCardBridge.Peer audit){
        title.setText(contact.name);
        number.setText(phone);number.setVisibility(phone==null||phone.equals(contact.name)?GONE:VISIBLE);
        profile.setVisibility(audit==null?GONE:VISIBLE);
        profile.setText(audit==null?"":"Audit · "+audit.name+(audit.rank.isEmpty()?"":"   ✦   "+
                getContext().getString(R.string.phone_rank,audit.rank)));
        portrait.bind(contact,photos,audit);
    }

    static LinearLayout screen(android.app.Activity activity,String heading){
        PhoneUi ui=new PhoneUi(activity);
        ui.window(activity);
        ScrollView scroll=new ScrollView(activity);scroll.setFillViewport(true);
        scroll.setBackground(ui.gradient(false));
        LinearLayout column=new LinearLayout(activity);
        column.setGravity(Gravity.CENTER);column.setOrientation(VERTICAL);
        boolean shortScreen=activity.getResources().getConfiguration().screenHeightDp<540;
        int pad=MysticUi.dp(activity,shortScreen?8:16);
        column.setPadding(pad,pad,pad,pad);
        TextView brand=new TextView(activity);
        ui.label(brand,"✦  MysticEgo   ·   "+heading,14,false);
        brand.setGravity(Gravity.CENTER);brand.setLetterSpacing(.04f);
        brand.setPadding(0,0,0,pad);
        column.addView(brand);
        LinearLayout stack=new LinearLayout(activity){
            @Override protected void onMeasure(int width,int height){
                int max=Math.min(MeasureSpec.getSize(width),MysticUi.dp(activity,shortScreen?680:460));
                super.onMeasure(MeasureSpec.makeMeasureSpec(max,MeasureSpec.EXACTLY),height);
            }
        };
        stack.setOrientation(VERTICAL);
        column.addView(stack,new LayoutParams(-1,-2));
        scroll.addView(column);
        MysticUi.safeInsets(scroll,0);activity.setContentView(scroll);scroll.requestApplyInsets();
        return stack;
    }
}
