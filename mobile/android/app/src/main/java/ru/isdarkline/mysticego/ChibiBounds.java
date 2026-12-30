package ru.isdarkline.mysticego;

/** Coordinates relative to the window manager's inset-fitted frame, in pixels. */
final class ChibiBounds {
    static final int HOLD_MS = 5000;
    private final boolean resizable;
    private double x = 1, y = .5, scale = 1;
    private double density = 1;
    private int availableWidth = 1, availableHeight = 1;
    int left, top, width, height;

    ChibiBounds(boolean resizable) {
        this.resizable = resizable;
    }

    private static double limit(double value, double min, double max, double fallback) {
        return Double.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    }

    void fit(int screenWidth, int screenHeight, int insetLeft, int insetTop,
             int insetRight, int insetBottom, float density) {
        availableWidth = Math.max(1, screenWidth - insetLeft - insetRight);
        availableHeight = Math.max(1, screenHeight - insetTop - insetBottom);
        this.density = density > 0 && Float.isFinite(density) ? density : 1;
        resize();
    }

    void place(double x, double y, double scale) {
        this.x = limit(x, 0, 1, 1);
        this.y = limit(y, 0, 1, .5);
        this.scale = resizable ? limit(scale, .65, 1.7, 1) : 1;
        resize();
    }

    double[] placement() {
        return new double[]{x, y, scale};
    }

    private void resize() {
        double baseWidth = (resizable ? 155 : 108) * density;
        double baseHeight = (resizable ? 216 : 76) * density;
        // A temporary small display must not overwrite the preferred zoom.
        double fitted = Math.min(scale, Math.min(availableWidth / baseWidth, availableHeight / baseHeight));
        width = Math.max(1, (int) Math.round(baseWidth * fitted));
        height = Math.max(1, (int) Math.round(baseHeight * fitted));
        left = (int) Math.round(x * (availableWidth - width));
        top = (int) Math.round(y * (availableHeight - height));
    }

    void move(double left, double top) {
        int travelX = availableWidth - width, travelY = availableHeight - height;
        if (travelX > 0) x = limit(left / travelX, 0, 1, x);
        if (travelY > 0) y = limit(top / travelY, 0, 1, y);
        this.left = (int) Math.round(x * travelX);
        this.top = (int) Math.round(y * travelY);
    }

    /** Use the starting span and center, avoiding incremental rounding and edge drift. */
    final class Gesture {
        private boolean active, moved;
        private double startX, startY, originX, originY;
        private double startSpan, startScale, centerX, centerY;

        void down(double rawX, double rawY) {
            active = true;
            moved = false;
            anchor(rawX, rawY);
        }

        private void anchor(double rawX, double rawY) {
            startX = rawX;
            startY = rawY;
            originX = left;
            originY = top;
            startSpan = 0;
        }

        void drag(double rawX, double rawY, int slop) {
            if (!active) return;
            double dx = rawX - startX, dy = rawY - startY;
            if (!moved && Math.hypot(dx, dy) <= slop) return;
            moved = true;
            move(originX + dx, originY + dy);
        }

        void multiple() {
            moved = true;
            startSpan = 0;
        }

        void pinch(double span) {
            if (!active || !resizable || span < 1 || !Double.isFinite(span)) return;
            moved = true;
            if (startSpan == 0) {
                startSpan = span;
                startScale = scale;
                centerX = left + width / 2.0;
                centerY = top + height / 2.0;
            } else {
                scale = limit(startScale * span / startSpan, .65, 1.7, startScale);
                resize();
                move(centerX - width / 2.0, centerY - height / 2.0);
            }
        }

        void remaining(double rawX, double rawY) {
            moved = true;
            anchor(rawX, rawY);
        }

        boolean up(double rawX, double rawY, int slop, long duration, int longPress) {
            drag(rawX, rawY, slop);
            boolean click = active && !moved && duration >= 0 && duration < longPress;
            cancel();
            return click;
        }

        boolean canHold() { return resizable && active && !moved; }

        boolean finishHold(long elapsedMs) {
            if (!canHold() || elapsedMs < HOLD_MS) return false;
            cancel();
            return true;
        }

        void cancel() {
            active = false;
        }
    }
}
