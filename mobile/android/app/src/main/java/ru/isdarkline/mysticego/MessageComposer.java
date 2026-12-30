package ru.isdarkline.mysticego;

import android.content.Context;
import android.graphics.Color;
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
        PhoneUi ui = new PhoneUi(context);
        setBackground(ui.touch(ui.surface,ui.line,24));
        input=new EditText(context) {
            private int measuredLines;

            @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
                super.onLayout(changed,l,t,r,b);
                // Keep the caret on screen when the available height shrinks
                // mid-draft. Normal text scrolling stays under user control.
                boolean resized = changed || getMaxLines() != measuredLines;
                measuredLines = getMaxLines();
                if (!resized || !hasFocus() || getSelectionEnd()<0 || getLayout()==null) return;
                int line=getLayout().getLineForOffset(getSelectionEnd());
                int start=getLayout().getLineTop(line), end=getLayout().getLineBottom(line);
                int visible=getHeight()-getCompoundPaddingTop()-getCompoundPaddingBottom();
                if (visible>0 && (start<getScrollY() || end>getScrollY()+visible)) {
                    scrollTo(getScrollX(),Math.max(0,Math.min(start,end-visible)));
                }
            }
        };
        input.setBackgroundColor(Color.TRANSPARENT);
        input.setTextColor(ui.ink);
        input.setHintTextColor(ui.muted);
        input.setTextSize(16);
        input.setGravity(Gravity.TOP | Gravity.START);
        input.setHint(hint);
        input.setOnFocusChangeListener((v,focus)->setBackground(ui.touch(ui.surface,focus?ui.accent:ui.line,24)));
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE|android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setMaxLines(5);
        input.setMinHeight(MysticUi.dp(context,48));
        input.setPadding(2*pad,pad,pad,pad);
        addView(input,new LayoutParams(0,-2,1));
        send=new ImageButton(context);
        send.setImageDrawable(ui.icon(R.drawable.ic_send_up,ui.back));
        send.setBackgroundTintList(null);
        send.setContentDescription(action);
        send.setBackground(ui.touch(ui.accent,ui.accent,24));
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
        boolean changed = send.isEnabled() != ready;
        send.setEnabled(ready);
        if (changed && ready && send.isLaidOut() && android.animation.ValueAnimator.areAnimatorsEnabled()) {
            send.animate().cancel();
            send.setScaleX(.88f);
            send.setScaleY(.88f);
            send.animate().scaleX(1).scaleY(1).setDuration(150).start();
        }
        send.setAlpha(ready?1f:.55f);
    }
}
