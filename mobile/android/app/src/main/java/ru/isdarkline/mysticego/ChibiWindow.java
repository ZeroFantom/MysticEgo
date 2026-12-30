package ru.isdarkline.mysticego;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.InsetDrawable;
import android.os.Build;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.TextView;

import static android.view.WindowManager.LayoutParams.*;

/** Non-focusable overlay. Touches outside its bounds still go to the underlying app. */
final class ChibiWindow {
    private final WindowManager manager;
    private final WindowManager.LayoutParams layout;
    private final FrameLayout root, body;
    private final View figure;
    private final ImageButton close;
    private final TextView countdown;
    private final Runnable holdTick = this::checkHold;
    private long holdStart;
    private final Runnable stop;
    private final ChibiBounds bounds;
    private final ChibiBounds.Gesture gesture;
    private final Runnable update = this::apply;
    private final Runnable refit = this::refresh;
    private final boolean resizable;
    private boolean shown, scheduled;

    ChibiWindow(Activity activity, String skin, Runnable stop) {
        this(activity, null, skin, stop, null);
    }

    ChibiWindow(Activity activity, View model, Runnable stop, Runnable tap) {
        this(activity, java.util.Objects.requireNonNull(model), null, stop, tap);
    }

    private ChibiWindow(Activity activity, View model, String skin, Runnable stop, Runnable tap) {
        Context context = Build.VERSION.SDK_INT >= 30
            ? activity.createWindowContext(TYPE_APPLICATION_OVERLAY, null) : activity.getApplicationContext();
        manager = context.getSystemService(WindowManager.class);
        this.stop = stop;
        resizable = model != null;
        bounds = new ChibiBounds(resizable);
        gesture = bounds.new Gesture();
        layout = new WindowManager.LayoutParams(1, 1, TYPE_APPLICATION_OVERLAY,
            FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT);
        // Overlay windows do not inherit Activity hardware acceleration.
        if (resizable) layout.flags |= FLAG_HARDWARE_ACCELERATED;
        // x/y are distances from the physical top left of the fitted frame, also in RTL.
        layout.gravity = Gravity.TOP | Gravity.LEFT;
        if (Build.VERSION.SDK_INT >= 30) {
            layout.setFitInsetsTypes(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            layout.setFitInsetsIgnoringVisibility(true);
        }
        layout.setTitle("MysticEgo · Чиби");
        root = new FrameLayout(context) {
            @Override protected void onConfigurationChanged(Configuration config) {
                super.onConfigurationChanged(config);
                cancelGesture();
                post(refit);
            }
        };
        // Keep both fingers in the same gesture, including over the countdown.
        root.setMotionEventSplittingEnabled(false);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.removeCallbacks(refit);
            view.post(refit);
            return insets;
        });
        body = new FrameLayout(context) {
            @Override public boolean onInterceptTouchEvent(MotionEvent event) { return true; }
            @Override public boolean onTouchEvent(MotionEvent event) {
                if (handle(event)) performClick();
                return true;
            }
            @Override public boolean performClick() { return super.performClick(); }
        };
        if (model != null) {
            figure = model;
            body.setContentDescription("Перетащите одним пальцем, измените размер двумя. Для закрытия удерживайте 5 секунд");
            body.setOnClickListener(v -> { if (shown) tap.run(); });
        } else {
            ImageView image = new ImageView(context);
            image.setImageResource(switch (skin) {
                case "ember" -> R.drawable.chibi_ember;
                case "traveller" -> R.drawable.chibi_traveller;
                default -> R.drawable.chibi_mica;
            });
            figure = image;
            body.setContentDescription("Чиби. Перетащите или коснитесь для смены стороны");
            body.setOnClickListener(v -> {
                double[] p = placement();
                place(p[0] > .5 ? 0 : 1, p[1], 1);
            });
        }
        root.addView(body, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT, Gravity.LEFT));
        if (resizable) {
            close = null;
            countdown = new TextView(context);
            MysticUi.title(countdown, "", 13);
            countdown.setBackground(MysticUi.card(context, MysticUi.SURFACE, 12));
            int pad = MysticUi.dp(context, 6);
            countdown.setPadding(pad, pad, pad, pad);
            countdown.setVisibility(View.GONE);
            root.addView(countdown, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.CENTER_HORIZONTAL));
        } else {
            countdown = null;
            close = new ImageButton(context);
            close.setImageResource(R.drawable.chibi_close);
            close.setContentDescription("Выключить чиби поверх приложений");
            close.setPadding(0, 0, 0, 0);
            close.setOnClickListener(v -> { if (shown) stop.run(); });
            root.addView(close, new FrameLayout.LayoutParams(1, 1, Gravity.TOP | Gravity.RIGHT));
        }
    }

    private void clearHold() {
        if (countdown == null) return;
        root.removeCallbacks(holdTick);
        countdown.setVisibility(View.GONE);
    }

    private void cancelGesture() {
        gesture.cancel();
        clearHold();
    }

    private void checkHold() {
        if (!shown || countdown == null || !gesture.canHold()) return;
        long elapsed = SystemClock.uptimeMillis() - holdStart;
        if (gesture.finishHold(elapsed)) {
            clearHold();
            stop.run();
            return;
        }
        long remaining = ChibiBounds.HOLD_MS - elapsed;
        long seconds = (remaining + 999) / 1000;
        countdown.setText("Закрытие · " + seconds + " с");
        countdown.setVisibility(View.VISIBLE);
        root.postDelayed(holdTick, remaining - (seconds - 1) * 1000);
    }

    void place(double x, double y, double scale) {
        cancelGesture();
        bounds.place(x, y, scale);
        schedule();
    }

    double[] placement() { return bounds.placement(); }

    private void measureArea() {
        DisplayMetrics display = root.getResources().getDisplayMetrics();
        // WindowManager already translates the origin past system bars. Subtract
        // insets from the available dimensions only, never add them a second time.
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowMetrics metrics = manager.getCurrentWindowMetrics();
            android.graphics.Insets safe = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Rect frame = metrics.getBounds();
            bounds.fit(frame.width(), frame.height(), safe.left, safe.top, safe.right, safe.bottom, display.density);
        } else {
            Rect visible = new Rect();
            if (root.isAttachedToWindow()) root.getWindowVisibleDisplayFrame(visible);
            bounds.fit(visible.isEmpty() ? display.widthPixels : visible.width(),
                       visible.isEmpty() ? display.heightPixels : visible.height(), 0, 0, 0, 0, display.density);
        }
        if (!resizable) {
            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) body.getLayoutParams();
            if (params.width != bounds.height) {
                params.width = bounds.height;
                body.setLayoutParams(params);
            }
        }
        if (close == null) return;
        int side = Math.min(MysticUi.dp(root.getContext(), 48), Math.min(bounds.width, bounds.height));
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) close.getLayoutParams();
        if (params.width != side) {
            params.width = params.height = side;
            close.setLayoutParams(params);
            close.setBackground(new InsetDrawable(MysticUi.ripple(root.getContext(), MysticUi.SURFACE, 24), side / 7));
        }
    }

    private void refresh() {
        if (!shown) return;
        try {
            measureArea();
            schedule();
        } catch (WindowManager.InvalidDisplayException | SecurityException ex) { stop.run(); }
    }

    boolean show() {
        if (shown) return true;
        if (figure.getParent() != null) return false;
        try {
            measureArea();
            copyLayout();
            body.addView(figure, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
            manager.addView(root, layout);
            shown = true;
            root.post(refit);
            return true;
        } catch (WindowManager.BadTokenException | WindowManager.InvalidDisplayException |
                 IllegalArgumentException | IllegalStateException | SecurityException ex) {
            hide();
            return false;
        }
    }

    void hide() {
        cancelGesture();
        scheduled = false;
        root.removeCallbacks(update);
        root.removeCallbacks(refit);
        boolean attached = shown || root.isAttachedToWindow();
        shown = false;
        try {
            if (attached) manager.removeViewImmediate(root);
        } catch (IllegalArgumentException | SecurityException ignored) {
            // The system can revoke overlay permission while removing this window.
        } finally {
            if (figure.getParent() == body) body.removeView(figure);
        }
    }

    private void copyLayout() {
        layout.width = bounds.width;
        layout.height = bounds.height;
        layout.x = bounds.left;
        layout.y = bounds.top;
    }

    private void schedule() {
        if (shown && !scheduled) {
            scheduled = true;
            root.postOnAnimation(update);
        }
    }

    private void apply() {
        scheduled = false;
        if (!shown || (layout.x == bounds.left && layout.y == bounds.top &&
                layout.width == bounds.width && layout.height == bounds.height)) return;
        copyLayout();
        try { manager.updateViewLayout(root, layout); }
        catch (WindowManager.BadTokenException | WindowManager.InvalidDisplayException |
               IllegalArgumentException | SecurityException ex) { stop.run(); }
    }

    private boolean handle(MotionEvent event) {
        if (!shown) return false;
        int count = event.getPointerCount();
        int slop = ViewConfiguration.get(root.getContext()).getScaledTouchSlop();
        float x = event.getRawX(), y = event.getRawY();
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                clearHold();
                gesture.down(x, y);
                if (resizable) {
                    holdStart = event.getDownTime();
                    root.postDelayed(holdTick, Math.max(0, holdStart + 1000 - SystemClock.uptimeMillis()));
                }
                return false;
            case MotionEvent.ACTION_POINTER_DOWN:
                clearHold();
                gesture.multiple();
                if (count == 2) gesture.pinch(span(event));
                return false;
            case MotionEvent.ACTION_MOVE:
                if (count == 1) gesture.drag(x, y, slop);
                else if (count == 2) gesture.pinch(span(event));
                if (!gesture.canHold()) clearHold();
                schedule();
                return false;
            case MotionEvent.ACTION_POINTER_UP:
                gesture.multiple();
                if (count == 2) {
                    int remaining = 1 - event.getActionIndex();
                    // getRawX(index) requires API 29. Both pointers share the same translation.
                    gesture.remaining(x + event.getX(remaining) - event.getX(),
                                      y + event.getY(remaining) - event.getY());
                }
                return false;
            case MotionEvent.ACTION_UP:
                clearHold();
                // A delayed main thread may process the release before the timer.
                if (gesture.canHold()) {
                    gesture.drag(x, y, slop);
                    if (gesture.finishHold(event.getEventTime() - holdStart)) {
                        stop.run();
                        return false;
                    }
                }
                boolean tap = gesture.up(x, y, slop, event.getEventTime() - event.getDownTime(),
                                         ViewConfiguration.getLongPressTimeout());
                schedule();
                return tap;
            case MotionEvent.ACTION_CANCEL:
                cancelGesture();
                return false;
            default:
                return false;
        }
    }

    private static double span(MotionEvent event) {
        return Math.hypot(event.getX(1) - event.getX(), event.getY(1) - event.getY());
    }
}
