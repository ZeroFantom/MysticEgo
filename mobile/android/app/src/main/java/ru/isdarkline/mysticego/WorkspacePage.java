package ru.isdarkline.mysticego;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Short native screens used before a web session and after a connection loss. */
final class WorkspacePage extends ScrollView {
    private final LinearLayout content;
    private final PhoneUi ui;
    private final WorkspaceSky sky;

    private WorkspacePage(Activity host) {
        super(host);
        ui = new PhoneUi(host);
        setFillViewport(true);
        setBackgroundColor(ui.back);
        LinearLayout page = new LinearLayout(host);
        page.setOrientation(LinearLayout.VERTICAL);
        sky = new WorkspaceSky(host,ui);
        page.addView(sky,new LinearLayout.LayoutParams(-1,dp(72)));
        content = new LinearLayout(host);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_VERTICAL);
        content.setPadding(dp(20),0,dp(20),dp(22));
        page.addView(content);
        addView(page, new LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.WRAP_CONTENT));
    }

    private int dp(int value) { return MysticUi.dp(getContext(),value); }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int width = MeasureSpec.getSize(widthSpec) - getPaddingLeft() - getPaddingRight();
        int height = MeasureSpec.getSize(heightSpec) - getPaddingTop() - getPaddingBottom();
        int inset = Math.max(dp(20),(width - dp(520))/2);
        if (content.getPaddingLeft() != inset) content.setPadding(inset,0,inset,dp(22));
        // Reserve space for both actions before allocating height to the scenery.
        super.onMeasure(widthSpec, heightSpec);
        int heightLimit = Math.min(dp(254), Math.round(width * .62f));
        int available = height - content.getMeasuredHeight();
        int artHeight = Math.max(dp(height < dp(660) ? 42 : 72), Math.min(available, heightLimit));
        LinearLayout.LayoutParams params = (LinearLayout.LayoutParams)sky.getLayoutParams();
        if (params.height != artHeight) {
            params.height = artHeight;
            sky.forceLayout();
            getChildAt(0).forceLayout();
            super.onMeasure(widthSpec, heightSpec);
        }
    }

    private TextView text(int resource,int sp,boolean heading,int gap) {
        TextView value = new TextView(getContext());
        ui.label(value,getContext().getString(resource),sp,heading);
        value.setPadding(0,dp(gap),0,0);
        if (heading && android.os.Build.VERSION.SDK_INT>=28) value.setAccessibilityHeading(true);
        content.addView(value);
        return value;
    }

    private void action(int label,boolean primary,Runnable perform) {
        Button button = new Button(getContext());
        ui.button(button,primary);
        button.setText(label);
        button.setOnClickListener(v -> perform.run());
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,-2);
        params.topMargin = dp(primary ? 22 : 10);
        content.addView(button,params);
    }

    private void reason(int icon,int title,int body) {
        LinearLayout group = new LinearLayout(getContext());
        group.setOrientation(LinearLayout.VERTICAL);
        TextView name = new TextView(getContext());
        ui.label(name,getContext().getString(title),16,true);
        name.setCompoundDrawablePadding(dp(9));
        name.setCompoundDrawablesRelativeWithIntrinsicBounds(ui.icon(icon,ui.accent),null,null,null);
        name.setGravity(Gravity.CENTER_VERTICAL);
        group.addView(name);
        TextView detail = new TextView(getContext());
        ui.label(detail,getContext().getString(body),15,false);
        detail.setPadding(0,dp(6),0,0);
        group.addView(detail);
        group.setPadding(dp(16),dp(16),dp(16),dp(16));
        group.setBackground(MysticUi.card(getContext(),ui.surface,18));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,-2);
        params.topMargin = dp(12);
        content.addView(group,params);
    }

    static WorkspacePage welcome(Activity host,Runnable grant,Runnable skip) {
        WorkspacePage screen = new WorkspacePage(host);
        screen.ui.window(host);
        MysticUi.safeInsets(screen,0);
        screen.text(R.string.workspace_welcome,27,true,0);
        screen.text(R.string.workspace_access,16,false,10);
        screen.reason(R.drawable.workspace_camera,R.string.workspace_media_title,R.string.workspace_media);
        screen.reason(R.drawable.nav_phone,R.string.workspace_connection_title,R.string.workspace_connection);
        screen.text(R.string.workspace_privacy,14,false,16);
        screen.action(R.string.workspace_allow,true,grant);
        screen.action(R.string.workspace_skip,false,skip);
        MysticUi.appear(screen.content);
        return screen;
    }

    static WorkspacePage offline(Activity host,Runnable retry,Runnable saved) {
        // Insets have already been applied by the parent of the WebView.
        WorkspacePage screen = new WorkspacePage(host);
        screen.text(R.string.workspace_offline,25,true,0);
        screen.text(R.string.workspace_offline_help,16,false,10);
        screen.action(R.string.workspace_retry,true,retry);
        screen.action(R.string.workspace_saved,false,saved);
        return screen;
    }
}
