package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.view.Gravity;
import android.widget.*;
import java.util.function.IntConsumer;

/** Scrollable action sheet with a pinned heading and individually focusable rows. */
final class MysticActions {
    static void show(Activity host,String title,String[] labels,String[] symbols,IntConsumer select){
        show(host,title,labels,symbols,null,select);
    }

    static void show(Activity host,String title,String[] labels,String[] symbols,String[] details,IntConsumer select){
        int space=MysticUi.dp(host,16);
        LinearLayout panel=new LinearLayout(host);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(space,space,space,space);
        panel.setBackground(MysticUi.card(host,MysticUi.SURFACE,28));
        TextView heading=new TextView(host);
        MysticUi.title(heading,title,21);
        heading.setPadding(space,0,space,space);
        panel.addView(heading);
        ScrollView scroll=new ScrollView(host);
        LinearLayout rows=new LinearLayout(host);
        rows.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(rows);
        panel.addView(scroll);
        AlertDialog dialog=new AlertDialog.Builder(host).setView(panel).create();
        for(int i=0;i<labels.length;i++){
            int index=i;
            LinearLayout row=new LinearLayout(host);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(space,0,space,0);
            row.setMinimumHeight(MysticUi.dp(host,52));
            row.setFocusable(true);
            row.setContentDescription(labels[i]);
            row.setBackground(MysticUi.ripple(host,Color.TRANSPARENT,20));
            TextView mark=new TextView(host);
            mark.setGravity(Gravity.CENTER);
            mark.setText(symbols==null?"☎":symbols[i]);
            mark.setTextColor(MysticUi.ACCENT);
            mark.setBackground(MysticUi.card(host,0xFF3B3152,20));
            row.addView(mark,new LinearLayout.LayoutParams(MysticUi.dp(host,36),MysticUi.dp(host,36)));
            TextView label=new TextView(host);
            LinearLayout text=new LinearLayout(host);
            text.setOrientation(LinearLayout.VERTICAL);
            text.setPaddingRelative(space,space/2,0,space/2);
            MysticUi.title(label,labels[i],16);
            text.addView(label);
            if(details!=null){
                TextView detail=new TextView(host);
                MysticUi.body(detail,details[i]);
                text.addView(detail);
                row.setContentDescription(labels[i]+". "+details[i]);
            }
            row.addView(text,new LinearLayout.LayoutParams(0,-2,1));
            row.setOnClickListener(v->{dialog.dismiss();select.accept(index);});
            LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,-2);
            rows.addView(row,params);
        }
        MysticUi.sheet(dialog);
    }
}
