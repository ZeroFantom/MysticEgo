package ru.isdarkline.mysticego;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;

/** The immersive panorama shared with the web client. One shooting star on entry, no idle animation. */
final class WorkspaceSky extends View {
    private final Drawable sky;
    private final Paint wash = new Paint();
    private final Paint star = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int background;
    private final float anchor;
    private ValueAnimator arrival;
    private float phase = 1;

    WorkspaceSky(Context context, PhoneUi ui) {
        super(context);
        background = ui.back;
        anchor = ui.light ? .61f : .45f;
        sky = context.getDrawable(ui.light ? R.drawable.workspace_sky_light : R.drawable.workspace_sky_dark).mutate();
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        star.setStrokeCap(Paint.Cap.ROUND);
        star.setStrokeWidth(getResources().getDisplayMetrics().density * 1.4f);
    }

    @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        if (width <= 0 || height <= 0) return;
        // Anchor the moon and bridge on the right, and keep the original proportions.
        float scale = Math.max((float)width / sky.getIntrinsicWidth(), (float)height / sky.getIntrinsicHeight());
        int w = Math.round(sky.getIntrinsicWidth() * scale);
        int h = Math.round(sky.getIntrinsicHeight() * scale);
        int x = Math.max(width - w, Math.min(0, Math.round(width * .5f - w * anchor)));
        sky.setBounds(x, 0, x + w, h);
        wash.setShader(new LinearGradient(0, height * .32f, 0, height,
                background & 0x00ffffff, background, Shader.TileMode.CLAMP));
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (arrival != null) arrival.cancel();
        phase = 1;
        if (!visible || !ValueAnimator.areAnimatorsEnabled()) return;
        arrival = ValueAnimator.ofFloat(0, 1);
        arrival.setDuration(1450);
        arrival.addUpdateListener(value -> {
            phase = (float)value.getAnimatedValue();
            invalidate();
        });
        arrival.start();
    }

    @Override protected void onDetachedFromWindow() {
        if (arrival != null) arrival.cancel();
        super.onDetachedFromWindow();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth(), h = getHeight();
        sky.draw(canvas);
        canvas.drawRect(0, 0, w, h, wash);
        if (phase >= 1) return;
        float x = w * (.34f - phase * .29f), y = h * (.12f + phase * .46f);
        float brightness = (float)Math.sin(phase * Math.PI);
        float radius = getResources().getDisplayMetrics().density * 3 * brightness;
        star.setColor(Color.WHITE);
        star.setAlpha(Math.round(100 * brightness));
        canvas.drawLine(x, y, x + w * .06f, y - h * .095f, star);
        star.setAlpha(Math.round(255 * brightness));
        canvas.drawLine(x - radius, y, x + radius, y, star);
        canvas.drawLine(x, y - radius, x, y + radius, star);
    }
}
