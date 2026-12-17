package ru.isdarkline.mysticego;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.PixelFormat;
import android.os.Build;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ImageButton;

import static android.view.WindowManager.LayoutParams.*;

/** Small non-focusable window. No requests for touches outside the figurine and its close button. */
final class ChibiWindow {
    private final WindowManager manager;
    private final WindowManager.LayoutParams layout;
    private final FrameLayout root;
    private final Runnable stop;
    private boolean shown;
    private int maxX, maxY;
    private int offsetX, offsetY;
    private boolean moved;

    ChibiWindow(Activity activity, String skin, Runnable stop) {
        Context context = Build.VERSION.SDK_INT >= 30
            ? activity.createWindowContext(TYPE_APPLICATION_OVERLAY, null) : activity.getApplicationContext();
        manager = context.getSystemService(WindowManager.class);
        this.stop = stop;
        int width = MysticUi.dp(context, 108), height = MysticUi.dp(context, 76);
        layout = new WindowManager.LayoutParams(width, height, TYPE_APPLICATION_OVERLAY,
            FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT);
        layout.gravity = Gravity.TOP | Gravity.LEFT;
        layout.setTitle("MysticEgo · Чиби");
        root = new FrameLayout(context) {
            @Override protected void onConfigurationChanged(Configuration config) {
                super.onConfigurationChanged(config);
                post(() -> {
                    if (shown) { bounds(); move(layout.x, layout.y); }
                });
            }
        };
        ImageView avatar = new ImageView(context);
        avatar.setImageResource(switch (skin) {
            case "ember" -> R.drawable.chibi_ember;
            case "traveller" -> R.drawable.chibi_traveller;
            default -> R.drawable.chibi_mica;
        });
        avatar.setContentDescription("Чиби. Перетащите или коснитесь для смены стороны");
        avatar.setOnClickListener(v -> move(layout.x > maxX / 2 ? 0 : maxX, layout.y));
        avatar.setOnTouchListener(this::drag);
        root.addView(avatar, new FrameLayout.LayoutParams(height, height, Gravity.LEFT));
        ImageButton close = new ImageButton(context);
        close.setImageResource(R.drawable.chibi_close);
        close.setContentDescription("Выключить чиби поверх приложений");
        int pad = MysticUi.dp(context, 8), button = MysticUi.dp(context, 48);
        close.setBackground(new android.graphics.drawable.InsetDrawable(
            MysticUi.ripple(context, MysticUi.SURFACE, 24), pad));
        close.setPadding(0, 0, 0, 0);
        close.setOnClickListener(v -> stop.run());
        root.addView(close, new FrameLayout.LayoutParams(button, button, Gravity.TOP | Gravity.RIGHT));
        bounds();
        layout.x = maxX;
        layout.y = maxY / 2;
    }

    private void bounds() {
        DisplayMetrics display = root.getResources().getDisplayMetrics();
        int width = display.widthPixels, height = display.heightPixels;
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowMetrics metrics = manager.getCurrentWindowMetrics();
            android.graphics.Insets safe = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            width = metrics.getBounds().width() - safe.left - safe.right;
            height = metrics.getBounds().height() - safe.top - safe.bottom;
        }
        maxX = Math.max(0, width - layout.width);
        maxY = Math.max(0, height - layout.height);
    }

    boolean show() {
        if (shown) return true;
        bounds();
        layout.x = ChibiPolicy.clamp(layout.x, maxX);
        layout.y = ChibiPolicy.clamp(layout.y, maxY);
        try {
            manager.addView(root, layout);
            shown = true;
            return true;
        } catch (WindowManager.BadTokenException | WindowManager.InvalidDisplayException | SecurityException ex) {
            return false;
        }
    }

    void hide() {
        if (!shown) return;
        shown = false;
        try { manager.removeViewImmediate(root); }
        catch (IllegalArgumentException ignored) { /* Already detached by the system. */ }
    }

    private void move(int x, int y) {
        if (!shown) return;
        layout.x = ChibiPolicy.clamp(x, maxX);
        layout.y = ChibiPolicy.clamp(y, maxY);
        try { manager.updateViewLayout(root, layout); }
        catch (IllegalArgumentException | SecurityException ex) { stop.run(); }
    }

    private boolean drag(View avatar, MotionEvent event) {
        int x = Math.round(event.getRawX()), y = Math.round(event.getRawY());
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                offsetX = x - layout.x;
                offsetY = y - layout.y;
                moved = false;
                break;
            case MotionEvent.ACTION_MOVE:
                int slop = android.view.ViewConfiguration.get(avatar.getContext()).getScaledTouchSlop();
                if (Math.abs(x - offsetX - layout.x) > slop || Math.abs(y - offsetY - layout.y) > slop) moved = true;
                if (moved) move(x - offsetX, y - offsetY);
                break;
            case MotionEvent.ACTION_UP:
                if (!moved) avatar.performClick();
                break;
            case MotionEvent.ACTION_CANCEL: moved = false; break;
        }
        return true;
    }
}
