package ru.isdarkline.mysticego;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.TextView;

/** Shared native visual language; system font scale and animation preference remain authoritative. */
final class MysticUi {
    static final int BACK=Color.rgb(19,18,27), SURFACE=Color.rgb(39,35,54), BORDER=Color.rgb(57,49,76);
    static final int INK=Color.rgb(244,239,255), MUTED=Color.rgb(190,177,216), ACCENT=Color.rgb(190,164,255);
    private MysticUi(){}
    static int dp(Context c,float v){return Math.round(v*c.getResources().getDisplayMetrics().density);}
    static GradientDrawable card(Context c,int color,int radius){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(c,radius));return d;
    }
    static RippleDrawable ripple(Context context,int fill,int radius){
        return new RippleDrawable(ColorStateList.valueOf(0x44796E9F),
            card(context,fill,radius),card(context,Color.WHITE,radius));
    }
    static GradientDrawable backdrop(){
        return new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{Color.rgb(37,27,59),BACK,BACK});
    }
    static void button(Button b,boolean primary){
        Context c=b.getContext();
        b.setAllCaps(false);b.setTextColor(primary?BACK:INK);b.setTextSize(14);
        b.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        b.setMinHeight(dp(c,48));b.setMinimumHeight(dp(c,48));b.setMinWidth(0);b.setMinimumWidth(0);
        b.setPadding(dp(c,8),dp(c,8),dp(c,8),dp(c,8));
        b.setBackgroundTintList(null);
        b.setBackground(ripple(c,primary?ACCENT:SURFACE,32));
    }
    static void title(TextView t,String text,float sp){
        t.setText(text);t.setTextSize(sp);t.setTextColor(INK);t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
    }
    static void body(TextView t,String text){
        t.setText(text);t.setTextSize(14);t.setTextColor(MUTED);t.setLineSpacing(dp(t.getContext(),3),1f);
    }
    static void safeInsets(View v,int inset){
        v.setOnApplyWindowInsetsListener((view,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                view.setPadding(inset+safe.left,inset+safe.top,inset+safe.right,inset+safe.bottom);
            }else view.setPadding(inset+insets.getSystemWindowInsetLeft(),inset+insets.getSystemWindowInsetTop(),inset+insets.getSystemWindowInsetRight(),inset+insets.getSystemWindowInsetBottom());
            return insets;
        });
    }
    static void sheet(android.app.AlertDialog dialog){
        dialog.show();
        android.view.Window window=dialog.getWindow();
        if(window!=null){
            window.setGravity(android.view.Gravity.BOTTOM);
            window.setBackgroundDrawableResource(android.R.color.transparent);
            window.setLayout(android.view.ViewGroup.LayoutParams.MATCH_PARENT,android.view.ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setWindowAnimations(android.R.style.Animation_InputMethod);
        }
    }
    static void appear(View view){
        view.animate().cancel();view.setAlpha(1f);view.setTranslationY(0f);
        if(!ValueAnimator.areAnimatorsEnabled())return;
        view.setAlpha(0f);view.setTranslationY(dp(view.getContext(),6));
        view.animate().alpha(1f).translationY(0f).setDuration(180).start();
    }
}
