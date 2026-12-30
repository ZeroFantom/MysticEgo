package ru.isdarkline.mysticego;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.Gravity;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.widget.Button;
import android.widget.LinearLayout;

/** Native destinations are above the IME. The web client has no duplicate dock. */
final class WorkspaceBar extends LinearLayout {
    private final PhoneUi colors;
    private final Button[] tabs = new Button[MobileNavigation.MORE + 1];
    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF highlight = new RectF();
    private ValueAnimator glide;
    private int requested = -1;
    private int selected = -1;
    private float left, right, destinationLeft, destinationRight;

    WorkspaceBar(Context context, String workspace, Runnable chats, Runnable assistant,
                 Runnable phone, Runnable saved, Runnable more) {
        super(context);
        colors = new PhoneUi(context);
        setOrientation(HORIZONTAL);
        setGravity(Gravity.CENTER_VERTICAL);
        setBaselineAligned(false);
        setPadding(dp(4), dp(4), dp(4), dp(4));
        setBackground(MysticUi.card(context, colors.surface, 24));
        setWillNotDraw(false);
        fill.setColor(colors.raised);
        addTab(MobileNavigation.CHATS, R.drawable.nav_chat, R.string.workspace_chats, R.string.workspace_chats_short,
            R.string.workspace_chats_description, chats);
        addTab(MobileNavigation.ASSISTANT, R.drawable.nav_assistant, R.string.workspace_assistant,
            R.string.workspace_assistant_short, R.string.workspace_assistant, assistant);
        addTab(MobileNavigation.PHONE, R.drawable.nav_phone, R.string.phone_title, R.string.workspace_phone_short,
            R.string.workspace_phone_description, phone);
        addTab(MobileNavigation.SAVED, R.drawable.nav_saved, R.string.workspace_saved, R.string.workspace_saved_short,
            R.string.workspace_saved_description, saved);
        addTab(MobileNavigation.MORE, R.drawable.nav_menu, R.string.workspace_more, R.string.workspace_more,
            R.string.workspace_more, more);
        workspace(workspace);
    }

    private int dp(int value) { return MysticUi.dp(getContext(), value); }

    void workspace(String mode) {
        tabs[MobileNavigation.MORE].setContentDescription(getContext().getString(
            R.string.workspace_more_description, MobileNavigation.workspaceName(mode)));
    }

    Button item(int index) { return tabs[index]; }

    private void addTab(int index, int icon, int title, int shortTitle, int description, Runnable open) {
        Context context = getContext();
        Button item = new Button(context);
        String full = context.getString(title), compact = context.getString(shortTitle);
        tabs[index] = item;
        MysticUi.button(item, false);
        item.setText(full);
        item.setTooltipText(full);
        item.setContentDescription(context.getString(description));
        item.setSingleLine(true);
        item.setGravity(Gravity.CENTER);
        item.setTextSize(12);
        item.setMinimumHeight(dp(56));
        item.setMinHeight(dp(56));
        item.setPadding(dp(2),dp(5),dp(2),dp(5));
        item.setStateListAnimator(null);
        item.setCompoundDrawablesWithIntrinsicBounds(0,icon,0,0);
        item.setCompoundDrawablePadding(dp(3));
        item.setBackground(colors.touch(Color.TRANSPARENT,Color.TRANSPARENT,18));
        item.setOnClickListener(v -> open.run());
        tint(item, false);
        item.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> {
            int width = r - l - item.getPaddingLeft() - item.getPaddingRight();
            String label = MobileNavigation.label(width, full, item.getPaint().measureText(full),
                compact, item.getPaint().measureText(compact));
            if (!label.contentEquals(item.getText())) item.setText(label);
        });
        addView(item, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));
    }

    private void tint(Button item, boolean active) {
        int ink = active ? colors.accent : colors.muted;
        item.setSelected(active);
        item.setTextColor(ink);
        item.setCompoundDrawableTintList(android.content.res.ColorStateList.valueOf(ink));
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int width = MeasureSpec.getSize(widthSpec) - getPaddingLeft() - getPaddingRight();
        int slots = MobileNavigation.slots(width,dp(48));
        for (int i=0; i<MobileNavigation.MORE; i++) {
            tabs[i].setVisibility(i < slots - 1 ? View.VISIBLE : View.GONE);
        }
        super.onMeasure(widthSpec, heightSpec);
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed,l,t,r,b);
        update(false);
    }

    void select(int tab) {
        if (requested == tab) return;
        requested = tab;
        if (isLaidOut()) update(true);
    }

    private void update(boolean animate) {
        int next = requested;
        if (next >= 0 && tabs[next].getVisibility() == GONE) next = MobileNavigation.MORE;
        int previous = selected;
        if (previous != next) {
            if (previous >= 0) tint(tabs[previous], false);
            if (next >= 0) tint(tabs[next], true);
            selected = next;
        }
        // Layout passes during a text or IME change must not interrupt a running transition.
        if (previous == next && next >= 0 && glide != null && glide.isRunning()
                && destinationLeft == tabs[next].getLeft() && destinationRight == tabs[next].getRight()) return;
        if (glide != null) glide.cancel();
        if (next < 0) { invalidate(); return; }
        float fromLeft = left, fromRight = right;
        float toLeft = tabs[next].getLeft(), toRight = tabs[next].getRight();
        destinationLeft = toLeft;
        destinationRight = toRight;
        if (animate && previous >= 0 && previous != next && ValueAnimator.areAnimatorsEnabled()) {
            glide = ValueAnimator.ofFloat(0f,1f);
            glide.setDuration(210);
            glide.setInterpolator(new DecelerateInterpolator());
            glide.addUpdateListener(value -> {
                float t = (float)value.getAnimatedValue();
                left = fromLeft + (toLeft - fromLeft) * t;
                right = fromRight + (toRight - fromRight) * t;
                invalidate();
            });
            glide.start();
        } else {
            left = toLeft;
            right = toRight;
            invalidate();
        }
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (selected < 0) return;
        highlight.set(left,getPaddingTop(),right,getHeight()-getPaddingBottom());
        fill.setColor(colors.raised);
        canvas.drawRoundRect(highlight,dp(18),dp(18),fill);
        // Keep a shape cue in addition to the tint for people with low colour vision.
        fill.setColor(colors.accent);
        float x = highlight.centerX(), y = highlight.top;
        canvas.drawRoundRect(x-dp(8),y,x+dp(8),y+dp(3),dp(2),dp(2),fill);
    }

    @Override protected void onDetachedFromWindow() {
        if (glide != null) glide.cancel();
        super.onDetachedFromWindow();
    }
}
