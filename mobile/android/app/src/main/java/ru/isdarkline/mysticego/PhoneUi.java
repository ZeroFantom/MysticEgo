package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.TextView;

/** Colours, focus states and touch targets scoped to the native phone surfaces. */
final class PhoneUi {
    final boolean light;
    final int back, surface, raised, line, ink, muted, accent, mint, rose, onMint, onRose;
    private final Context context;

    PhoneUi(Context context){
        this.context=context;
        light=(context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_NO;
        back=light?0xfff6f3fc:0xff151225;
        surface=light?0xffffffff:0xff221c35;
        raised=light?0xffeee8fc:0xff342a4c;
        line=light?0xffc7b9dc:0xff57476f;
        ink=light?0xff251b3b:0xfffaf7ff;
        muted=light?0xff57496d:0xffd0c4e7;
        accent=light?0xff644197:0xffd2b6ff;
        mint=light?0xff08644f:0xff99f2d4;
        onMint=light?Color.WHITE:0xff0b352c;
        rose=light?0xffffe1eb:0xff582d48;
        onRose=light?0xff882043:0xffffe3eb;
    }

    static boolean twoColumns(int widthDp,int heightDp){
        return widthDp>=500 && widthDp>heightDp;
    }

    static boolean separateActions(int availableWidthDp,float fontScale){
        // Reserve room for the longest localized caption and the space between buttons.
        return availableWidthDp < 12 + 2 * (16 + Math.ceil(96 * fontScale));
    }

    static int dockLimit(int available,int minimum,boolean split){
        if(split)return available;
        return Math.min(available,Math.max(minimum,Math.round(available*.59f)));
    }

    private int dp(int value){return MysticUi.dp(context,value);}

    void window(Activity host){
        Window window=host.getWindow();
        // onCreate may run before setContentView. PhoneWindow needs its decor
        // before it can return an insets controller, even on Android 14.
        View decor=window.getDecorView();
        window.setStatusBarColor(back);
        window.setNavigationBarColor(back);
        if(Build.VERSION.SDK_INT>=30){
            int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    |WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController controller=window.getInsetsController();
            if(controller!=null)controller.setSystemBarsAppearance(light?mask:0,mask);
        }else{
            int mask=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int flags=decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(light?flags|mask:flags&~mask);
        }
    }

    AlertDialog.Builder dialog(){
        return light?new AlertDialog.Builder(context,android.R.style.Theme_Material_Light_Dialog_Alert)
                :new AlertDialog.Builder(context);
    }

    GradientDrawable gradient(boolean panel){
        int from=light?0xffe6dcfc:0xff382554;
        GradientDrawable fill=new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                panel?new int[]{from,surface,surface}:new int[]{from,back,back});
        if(panel){fill.setCornerRadius(dp(28));fill.setStroke(dp(1),line);}
        return fill;
    }

    private GradientDrawable shape(int color,int border,int width,int radius){
        GradientDrawable d=MysticUi.card(context,color,radius);
        d.setStroke(dp(width),border);
        return d;
    }

    private StateListDrawable outline(int fill,int edge,int focus,int radius){
        StateListDrawable result=new StateListDrawable();
        result.addState(new int[]{android.R.attr.state_focused},shape(fill,focus,3,radius));
        result.addState(new int[]{},shape(fill,edge,1,radius));
        return result;
    }

    RippleDrawable touch(int fill,int edge,int radius){
        return touch(fill,edge,ink,radius);
    }

    private RippleDrawable touch(int fill,int edge,int focus,int radius){
        return new RippleDrawable(ColorStateList.valueOf(light?0x277548a5:0x36eee0ff),
                outline(fill,edge,focus,radius),MysticUi.card(context,Color.WHITE,radius));
    }

    Drawable icon(int resource,int color){
        Drawable icon=context.getDrawable(resource).mutate();
        icon.setTint(color);
        return icon;
    }

    void field(TextView field){
        field.setTextColor(ink);
        field.setHintTextColor(muted);
        field.setMinHeight(dp(52));
        field.setBackgroundTintList(null);
        field.setBackground(outline(surface,line,accent,20));
        field.setPaddingRelative(dp(14),dp(10),dp(14),dp(10));
    }

    void button(Button button,boolean primary){
        MysticUi.button(button,primary);
        button.setSingleLine(false);
        button.setEllipsize(null);
        button.setGravity(Gravity.CENTER);
        button.setTextSize(16);
        button.setTextColor(primary?back:ink);
        button.setStateListAnimator(null);
        button.setBackground(touch(primary?accent:raised,primary?accent:line,18));
        button.setPadding(dp(8),dp(10),dp(8),dp(10));
    }

    void callAction(Button button,boolean answer,boolean stacked){
        button(button,false);
        int color=answer?onMint:onRose,fill=answer?mint:rose;
        button.setTextColor(color);
        button.setMinHeight(dp(stacked?80:56));
        button.setBackground(touch(fill,answer?fill:(light?0xffaf5070:0xffef9ab5),color,22));
        Drawable handset=icon(answer?R.drawable.nav_phone:R.drawable.phone_end,color);
        button.setCompoundDrawablePadding(dp(6));
        button.setCompoundDrawablesRelativeWithIntrinsicBounds(stacked?null:handset,stacked?handset:null,null,null);
    }

    void label(TextView view,CharSequence value,int size,boolean heading){
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(heading?ink:muted);
        view.setTypeface(Typeface.create(heading?"sans-serif-medium":"sans-serif",Typeface.NORMAL));
        view.setLineSpacing(dp(2),1f);
    }
}
