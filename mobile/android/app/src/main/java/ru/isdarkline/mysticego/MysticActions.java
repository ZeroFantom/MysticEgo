package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.function.IntConsumer;

/** Scrollable action sheet with a pinned heading and individually focusable rows. */
final class MysticActions {
    private final Activity host;
    private final List<Item> items = new ArrayList<>();
    private int heading;

    private record Item(int section, String title, int icon, String detail, Runnable select) {}

    MysticActions(Activity host) {
        this.host = host;
    }

    void section(int resource) { heading = resource; }

    void add(int title, int icon, Runnable select) {
        add(host.getString(title), icon, select);
    }

    void add(String title, int icon, Runnable select) {
        add(title, icon, null, select);
    }

    private void add(String title, int icon, String detail, Runnable select) {
        items.add(new Item(heading, title, icon, detail, select));
        heading = 0;
    }

    static void show(Activity host, String title, String[] labels, int[] icons, IntConsumer select) {
        show(host, title, labels, icons, null, select);
    }

    static void show(Activity host, String title, String[] labels, int[] icons,
                     String[] details, IntConsumer select) {
        MysticActions sheet = new MysticActions(host);
        for (int i=0; i<labels.length; i++) {
            int index = i;
            sheet.add(labels[i], icons[i], details == null ? null : details[i], () -> select.accept(index));
        }
        sheet.show(title);
    }

    void show(String title) {
        PhoneUi ui = new PhoneUi(host);
        int space = MysticUi.dp(host, 16);
        LinearLayout panel = new LinearLayout(host);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(space, space, space, space);
        panel.setBackground(ui.gradient(true));
        AlertDialog dialog = ui.dialog().setView(panel).create();

        LinearLayout header = new LinearLayout(host);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPaddingRelative(space/2, 0, 0, space/2);
        header.addView(heading(host, ui, title, 22), new LinearLayout.LayoutParams(0, -2, 1));
        ImageButton close = new ImageButton(host);
        close.setContentDescription(host.getString(R.string.workspace_dialog_close));
        close.setImageDrawable(ui.icon(R.drawable.chibi_close, ui.ink));
        close.setBackgroundTintList(null);
        close.setBackground(ui.touch(ui.raised, ui.line, 24));
        close.setOnClickListener(v -> dialog.dismiss());
        header.addView(close, new LinearLayout.LayoutParams(3*space, 3*space));
        panel.addView(header);

        ScrollView scroll = new ScrollView(host);
        LinearLayout rows = new LinearLayout(host);
        rows.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(rows);
        panel.addView(scroll, new LinearLayout.LayoutParams(-1, -2));
        for (Item item : items) {
            if (item.section() != 0) {
                TextView heading = heading(host, ui, host.getString(item.section()), 15);
                heading.setTextColor(ui.accent);
                heading.setPaddingRelative(space/2, rows.getChildCount() == 0 ? space/2 : space, 0, space/2);
                rows.addView(heading);
            }
            LinearLayout row = action(host, ui, item.title(), item.icon(), item.detail());
            row.setOnClickListener(v -> {
                dialog.dismiss();
                item.select().run();
            });
            rows.addView(row, new LinearLayout.LayoutParams(-1, -2));
        }
        MysticUi.sheet(dialog);
    }

    private static TextView heading(Activity host, PhoneUi ui, String title, int size) {
        TextView heading = new TextView(host);
        ui.label(heading, title, size, true);
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        return heading;
    }

    private static LinearLayout action(Activity host, PhoneUi ui, String title, int icon, String detail) {
        int pad = MysticUi.dp(host, 8);
        LinearLayout row = new LinearLayout(host);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(pad, 0, pad, 0);
        row.setMinimumHeight(MysticUi.dp(host, 56));
        row.setFocusable(true);
        row.setContentDescription(detail == null ? title : title + ". " + detail);
        row.setBackground(ui.touch(Color.TRANSPARENT, Color.TRANSPARENT, 18));
        ImageView mark = new ImageView(host);
        mark.setScaleType(ImageView.ScaleType.CENTER);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        mark.setImageDrawable(ui.icon(icon, ui.accent));
        mark.setBackground(MysticUi.card(host, ui.raised, 14));
        row.addView(mark, new LinearLayout.LayoutParams(MysticUi.dp(host, 38), MysticUi.dp(host, 38)));
        LinearLayout text = new LinearLayout(host);
        text.setOrientation(LinearLayout.VERTICAL);
        text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        text.setPaddingRelative(MysticUi.dp(host, 14), pad, 0, pad);
        TextView label = new TextView(host);
        ui.label(label, title, 16, true);
        text.addView(label);
        if (detail != null) {
            TextView subtitle = new TextView(host);
            ui.label(subtitle, detail, 15, false);
            text.addView(subtitle);
        }
        row.addView(text, new LinearLayout.LayoutParams(0, -2, 1));
        return row;
    }
}
