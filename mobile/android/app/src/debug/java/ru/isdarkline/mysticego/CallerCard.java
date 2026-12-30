package ru.isdarkline.mysticego;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.*;

/** A SIM call and the offline rehearsal share the same portrait, typography and controls. */
final class CallerCard extends LinearLayout {
    private final TextView title,number,profile;
    private final ContactPortrait portrait;
    private final ContactPhotos photos;
    private final boolean compact;
    private int dp(int size){return MysticUi.dp(getContext(),size);}
    private LayoutParams block(int top){
        LayoutParams p=new LayoutParams(-1,-2);p.topMargin=dp(top);return p;
    }
    private TextView line(String value,int sp,int color){
        TextView text=new TextView(getContext());
        text.setText(value);text.setTextColor(color);text.setTextSize(sp);
        text.setGravity(Gravity.CENTER);text.setIncludeFontPadding(false);
        return text;
    }
    CallerCard(Context context,ContactPhotos photos,String state,boolean compact,boolean ringing,
               Runnable accept,Runnable end){
        super(context);
        this.photos=photos;this.compact=compact;
        setOrientation(VERTICAL);setGravity(Gravity.CENTER_HORIZONTAL);
        int h=dp(compact?12:20),v=dp(compact?12:25);
        setPadding(h,v,h,v);
        GradientDrawable panel=new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{0xff342552,0xff231d36,0xff1d192b});
        panel.setCornerRadius(dp(32));panel.setStroke(dp(1),0xff514069);
        setBackground(panel);
        TextView status=line(state,13,0xffe6d9ff);
        status.setLetterSpacing(.04f);
        status.setBackground(MysticUi.card(context,0x44392359,24));
        status.setPadding(dp(16),dp(8),dp(16),dp(8));
        status.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        addView(status);
        ContactPortrait.Sky sky=new ContactPortrait.Sky(context);
        portrait=new ContactPortrait(context,true);
        int size=dp(compact?84:148);
        sky.addView(portrait,new FrameLayout.LayoutParams(size,size,Gravity.CENTER));
        addView(sky,new LayoutParams(-1,dp(compact?105:200)));
        title=line("",compact?22:30,MysticUi.INK);
        title.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        title.setMaxLines(2);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        addView(title,block(0));
        number=line("",16,0xffcbbddb);
        number.setTextDirection(TEXT_DIRECTION_LTR);addView(number,block(7));
        profile=line("",14,0xffe4d8ff);
        profile.setBackground(MysticUi.card(context,0xff403259,24));
        profile.setPadding(dp(15),dp(7),dp(15),dp(7));
        LayoutParams badge=new LayoutParams(-2,-2);badge.topMargin=dp(12);addView(profile,badge);
        LinearLayout actions=new LinearLayout(context);
        actions.setGravity(Gravity.CENTER);
        if(end!=null)addAction(actions,ringing?"Отклонить":"Завершить",false,end);
        if(accept!=null)addAction(actions,"Ответить",true,accept);
        if(actions.getChildCount()>0)addView(actions,block(compact?14:32));
    }
    private void addAction(LinearLayout row,String label,boolean answer,Runnable run){
        Context c=getContext();
        LinearLayout target=new LinearLayout(c);
        target.setOrientation(VERTICAL);target.setGravity(Gravity.CENTER);
        target.setFocusable(true);target.setContentDescription(label);
        target.setOnClickListener(v->run.run());
        target.setBackground(MysticUi.ripple(c,Color.TRANSPARENT,30));
        int size=dp(compact?54:72);
        ImageView icon=new ImageView(c);icon.setImageResource(R.drawable.nav_phone);
        int p=dp(compact?14:20);icon.setPadding(p,p,p,p);
        icon.setColorFilter(answer?0xff11382c:0xff541427);
        if(!answer)icon.setRotation(135);
        icon.setBackground(MysticUi.card(c,answer?0xff83e3c2:0xffff91a7,50));
        icon.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        target.addView(icon,new LayoutParams(size,size));
        TextView caption=line(label,14,answer?0xffacefd6:0xffffb9c9);
        caption.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        target.addView(caption,block(8));
        row.addView(target,new LayoutParams(0,-2,1));
    }
    void display(PhoneBook.Contact contact,String phone,AuditCardBridge.Peer audit){
        title.setText(contact.name);
        number.setText(phone);number.setVisibility(phone==null||phone.equals(contact.name)?GONE:VISIBLE);
        profile.setVisibility(audit==null?GONE:VISIBLE);
        profile.setText(audit==null?"":"Audit · "+audit.name+(audit.rank.isEmpty()?"":"   ✦   Ранг "+audit.rank));
        portrait.bind(contact,photos,audit);
    }
    static LinearLayout screen(android.app.Activity activity,String heading){
        ScrollView scroll=new ScrollView(activity);scroll.setFillViewport(true);
        scroll.setBackground(MysticUi.backdrop());
        LinearLayout column=new LinearLayout(activity);
        column.setGravity(Gravity.CENTER);column.setOrientation(VERTICAL);
        int pad=MysticUi.dp(activity,16);
        column.setPadding(pad,pad,pad,pad);
        TextView brand=new TextView(activity);MysticUi.body(brand,heading);
        brand.setGravity(Gravity.CENTER);brand.setLetterSpacing(.08f);
        brand.setPadding(0,0,0,pad);
        column.addView(brand);
        LinearLayout stack=new LinearLayout(activity){
            @Override protected void onMeasure(int width,int height){
                int max=Math.min(MeasureSpec.getSize(width),MysticUi.dp(activity,460));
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
