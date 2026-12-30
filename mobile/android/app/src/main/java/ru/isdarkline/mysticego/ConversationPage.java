package ru.isdarkline.mysticego;

import android.app.Activity;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageButton;
import android.widget.ScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;

/** Shared reading surface for device-local messages. No data crosses this view. */
final class ConversationPage extends LinearLayout {
    final PhoneUi ui;
    private final LinearLayout controls;
    private final LinearLayout header;
    private final ScrollView controlsPane;
    private MessageComposer composer;
    private int controlsLimit;
    private View history;

    ConversationPage(Activity host, String title) {
        super(host);
        ui = new PhoneUi(host);
        ui.window(host);
        setOrientation(VERTICAL);
        setBackground(ui.gradient(false));
        int pad = MysticUi.dp(host, 14);
        setPadding(pad, pad, pad, pad);
        MysticUi.safeInsets(this,pad);
        controlsPane = new ScrollView(host) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(controlsLimit, MeasureSpec.AT_MOST));
            }
        };
        controls = new LinearLayout(host);
        controls.setOrientation(VERTICAL);
        controlsPane.addView(controls);
        addView(controlsPane, new LayoutParams(-1,-2));
        header = new LinearLayout(host);
        header.setGravity(Gravity.CENTER_VERTICAL);
        ImageButton back = new ImageButton(host);
        back.setImageDrawable(ui.icon(R.drawable.action_back, ui.ink));
        back.setContentDescription(host.getString(R.string.workspace_back));
        back.setBackgroundTintList(null);
        back.setBackground(ui.touch(ui.surface, ui.line, 20));
        back.setOnClickListener(v -> host.finish());
        int side = MysticUi.dp(host, 48);
        header.addView(back, new LayoutParams(side,side));
        TextView heading = new TextView(host);
        ui.label(heading,title,24,true);
        heading.setPaddingRelative(pad, 0, 0, 0);
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        header.addView(heading,new LayoutParams(0,-2,1));
        header.setPadding(0,0,0,pad);
        controls.addView(header);
    }

    void control(View view) { controls.addView(view); }

    void conversation(View list, MessageComposer composer) {
        this.composer = composer;
        history = list;
        addView(list,new LayoutParams(-1,0,1));
        addView(composer,new LayoutParams(-1,-2));
    }

    @Override protected void onMeasure(int widthSpec,int heightSpec) {
        if (composer != null) {
            int height = Math.max(0,MeasureSpec.getSize(heightSpec)-getPaddingTop()-getPaddingBottom());
            int width = Math.max(0,MeasureSpec.getSize(widthSpec)-getPaddingLeft()-getPaddingRight());
            // With a docked IME, keep the editor and send control reachable. The
            // recipient, permissions and status remain in the scrollable pane.
            boolean compact = height < MysticUi.dp(getContext(),300);
            header.setVisibility(compact ? GONE : VISIBLE);
            int lines = compact ? 1 : Math.min(5,Math.max(1,height/(4*composer.input.getLineHeight())));
            if (composer.input.getMaxLines()!=lines) composer.input.setMaxLines(lines);
            composer.measure(MeasureSpec.makeMeasureSpec(width,MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(0,MeasureSpec.UNSPECIFIED));
            boolean emptyList = history instanceof ListView list && list.getCount()==0;
            int reserve = emptyList ? 0 : Math.min(height / 5, MysticUi.dp(getContext(),80));
            int limit = Math.max(0,height-composer.getMeasuredHeight()-reserve);
            if (controlsLimit!=limit) {
                controlsLimit=limit;
                controlsPane.forceLayout();
            }
        }
        super.onMeasure(widthSpec,heightSpec);
    }
}
