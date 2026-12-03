package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.widget.*;
import java.util.function.IntConsumer;

/** Scrollable action sheet with a pinned heading and individually focusable rows. */
final class MysticActions {
    static void show(Activity host,String title,String[] labels,String[] symbols,IntConsumer select){
        int space=MysticUi.dp(host,16);
        LinearLayout panel=new LinearLayout(host);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(space,space,space,space);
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
            row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x44796E9F),MysticUi.card(host,MysticUi.SURFACE,14),null));
            TextView mark=new TextView(host);
            mark.setGravity(Gravity.CENTER);
            mark.setText(symbols==null?"☎":symbols[i]);
            mark.setTextColor(MysticUi.ACCENT);
            row.addView(mark,new LinearLayout.LayoutParams(MysticUi.dp(host,28),-2));
            TextView label=new TextView(host);
            label.setPadding(space,space/2,0,space/2);
            MysticUi.title(label,labels[i],16);
            row.addView(label,new LinearLayout.LayoutParams(0,-2,1));
            row.setOnClickListener(v->{dialog.dismiss();select.accept(index);});
            LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,-2);
            params.bottomMargin=MysticUi.dp(host,4);
            rows.addView(row,params);
        }
        MysticUi.sheet(dialog);
    }
}
