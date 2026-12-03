package ru.isdarkline.mysticego;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.widget.*;

/** Multiline editor with a fixed circular send target. */
final class MessageComposer extends LinearLayout {
    final EditText input;
    final ImageButton send;
    MessageComposer(Context context,String hint,String action){
        super(context);
        int pad=MysticUi.dp(context,6);
        setPadding(pad,pad,pad,pad);
        setGravity(Gravity.BOTTOM);
        setBackground(MysticUi.card(context,MysticUi.SURFACE,28));
        input=new EditText(context);
        input.setBackgroundColor(Color.TRANSPARENT);
        input.setTextColor(MysticUi.INK);
        input.setHintTextColor(MysticUi.MUTED);
        input.setTextSize(16);
        input.setHint(hint);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE|android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setMaxLines(5);
        input.setMinHeight(MysticUi.dp(context,48));
        input.setPadding(2*pad,pad,pad,pad);
        addView(input,new LayoutParams(0,-2,1));
        send=new ImageButton(context);
        send.setImageResource(R.drawable.ic_send_up);
        send.setContentDescription(action);
        send.setBackground(new RippleDrawable(ColorStateList.valueOf(0x44796E9F),MysticUi.card(context,MysticUi.ACCENT,48),null));
        int size=MysticUi.dp(context,48);
        addView(send,new LayoutParams(size,size));
        input.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence value,int start,int count,int after){}
            public void afterTextChanged(android.text.Editable value){}
            public void onTextChanged(CharSequence value,int start,int before,int count){update();}
        });
        update();
    }
    private void update(){
        boolean ready=!input.getText().toString().trim().isEmpty();
        send.setEnabled(ready);
        send.setAlpha(ready?1f:.55f);
    }
}
