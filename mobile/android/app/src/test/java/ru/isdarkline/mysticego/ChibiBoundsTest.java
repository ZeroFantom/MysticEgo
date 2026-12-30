package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class ChibiBoundsTest {
    private static ChibiBounds portrait() {
        ChibiBounds b = new ChibiBounds(true);
        b.fit(1080, 2400, 0, 90, 0, 120, 3f);
        return b;
    }

    private static void inside(ChibiBounds b, int width, int height) {
        assertTrue(b.left >= 0 && b.top >= 0);
        assertTrue(b.width > 0 && b.left + b.width <= width);
        assertTrue(b.height > 0 && b.top + b.height <= height);
    }

    @Test public void onlyMiniClosesOnceAfterFiveSecondsWithOneStillFinger() {
        ChibiBounds.Gesture g = portrait().new Gesture();
        g.down(200, 300);
        g.drag(203, 304, 8);
        assertFalse(g.finishHold(4999));
        assertTrue(g.finishHold(5000));
        assertFalse(g.finishHold(5100));
        assertFalse(g.up(200, 300, 8, 5100, 500));

        g.down(200, 300);
        assertFalse(g.up(200, 300, 8, 4999, 500));
        assertFalse(g.finishHold(5000));
        g.down(200, 300);
        assertTrue(g.finishHold(5070));

        ChibiBounds.Gesture sticker = new ChibiBounds(false).new Gesture();
        sticker.down(200, 300);
        assertFalse(sticker.finishHold(5000));
    }

    @Test public void dragSecondFingerOrCancelDisarmsHoldUntilNewDown() {
        ChibiBounds.Gesture g = portrait().new Gesture();
        g.down(200, 300);
        g.drag(212, 300, 8);
        g.drag(200, 300, 8);
        assertFalse(g.finishHold(5010));
        g.down(200, 300);
        g.multiple();
        g.pinch(80);
        g.remaining(200, 300);
        assertFalse(g.finishHold(5010));
        g.down(200, 300);
        g.cancel();
        assertFalse(g.finishHold(5010));
        g.down(200, 300);
        assertTrue(g.up(200, 300, 8, 190, 500));
        assertFalse(g.finishHold(5010));
    }

    @Test public void initialSizeAndRotationUseTheInsetFittedOriginExactlyOnce() {
        ChibiBounds b = portrait();
        assertEquals(465, b.width);
        assertEquals(648, b.height);
        assertEquals(1080 - 465, b.left);
        assertEquals((2190 - 648) / 2, b.top);
        b.place(.25, 1, 1);
        b.fit(2400, 1080, 135, 60, 75, 120, 3f);
        inside(b, 2190, 900);
        assertEquals(Math.round((2190 - 465) * .25), b.left);
        assertEquals(900, b.top + b.height);
        b.fit(1080, 2400, 0, 90, 0, 120, 3f);
        assertArrayEquals(new double[]{.25, 1, 1}, b.placement(), 0);
    }

    @Test public void scaleKeepsCenterAndDoesNotAccumulateRoundingBetweenFrames() {
        ChibiBounds b = portrait();
        b.place(.5, .47, 1);
        double x = b.left + b.width / 2.0, y = b.top + b.height / 2.0;
        ChibiBounds.Gesture g = b.new Gesture();
        g.down(420, 810);
        g.multiple();
        g.pinch(100);
        for (int i = 0; i < 10; i++) {
            for (int span : new int[]{45, 98, 131, 175, 140, 103, 80, 100}) {
                g.pinch(span);
                inside(b, 1080, 2190);
                assertEquals(x, b.left + b.width / 2.0, .5);
                assertEquals(y, b.top + b.height / 2.0, .5);
                assertEquals(Math.max(.65, Math.min(1.7, span / 100.0)), b.placement()[2], 1e-8);
            }
        }
        assertFalse(g.up(420, 810, 8, 200, 500));
    }

    @Test public void closingPinchOnAnEdgeRestoresCenterAndRemainingPointerDragsWithoutJump() {
        ChibiBounds b = portrait();
        b.place(1, 0, 1);
        int right = b.left;
        ChibiBounds.Gesture g = b.new Gesture();
        g.down(660, 200);
        g.multiple();
        g.pinch(50);
        g.pinch(200);
        assertEquals(1080, b.left + b.width);
        assertEquals(0, b.top);
        g.pinch(50);
        assertEquals(right, b.left);
        g.remaining(830, 270);
        g.drag(830, 270, 8);
        assertEquals(right, b.left);
        g.drag(810, 290, 8);
        assertEquals(right - 20, b.left);
        assertEquals(20, b.top);
        assertFalse(g.up(810, 290, 8, 190, 500));
    }

    @Test public void requireOneShortStationaryTapEvenWhenMoveEventsAreCoalesced() {
        ChibiBounds b = portrait();
        ChibiBounds.Gesture g = b.new Gesture();
        g.down(200, 300);
        g.drag(203, 304, 8);
        assertTrue(g.up(200, 303, 8, 160, 500));
        assertFalse(g.up(200, 303, 8, 161, 500));
        g.down(200, 300);
        assertFalse(g.up(200, 300, 8, 500, 500));
        g.down(200, 300);
        assertFalse(g.up(178, 300, 8, 110, 500));
        g.down(200, 300);
        g.drag(193, 293, 8);
        assertFalse(g.up(200, 300, 8, 100, 500));
        g.down(200, 300);
        g.multiple();
        g.remaining(200, 300);
        assertFalse(g.up(200, 300, 8, 210, 500));
        g.down(200, 300);
        g.cancel();
        int left = b.left;
        assertFalse(g.up(5, 400, 8, 230, 500));
        assertEquals(left, b.left);
    }

    @Test public void smallWindowFitsBothAxesAndPreservesRequestedPlacementAcrossRotation() {
        ChibiBounds b = portrait();
        b.place(.3, .7, 1.7);
        b.fit(300, 140, 15, 20, 33, 25, 2.75f);
        inside(b, 252, 95);
        assertEquals(95, b.height);
        assertEquals(155.0 / 216.0, (double) b.width / b.height, .01);
        b.fit(1080, 2400, 0, 90, 0, 120, 3f);
        assertEquals(791, b.width);
        assertArrayEquals(new double[]{.3, .7, 1.7}, b.placement(), 0);
        b.move(-5000, 9999);
        assertArrayEquals(new double[]{0, 1, 1.7}, b.placement(), 0);
        inside(b, 1080, 2190);
    }

    @Test public void invalidRestoredValuesAndHugeDragsCannotMoveWindowOutsideDisplay() {
        ChibiBounds b = portrait();
        b.place(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY);
        assertArrayEquals(new double[]{1, .5, 1}, b.placement(), 0);
        b.place(-4, 12, 0);
        assertArrayEquals(new double[]{0, 1, .65}, b.placement(), 0);
        double[] saved = b.placement();
        saved[0] = 999;
        assertEquals(0, b.placement()[0], 0);
        b.move(Double.MAX_VALUE, -Double.MAX_VALUE);
        inside(b, 1080, 2190);
        b.fit(20, 20, 25, 22, 38, 40, 4f);
        inside(b, 1, 1);
    }

    @Test public void staticStickerKeepsItsOriginalSizeAndIgnoresPinch() {
        ChibiBounds b = new ChibiBounds(false);
        b.fit(390, 844, 0, 50, 0, 46, 1f);
        b.place(1, .5, 1.5);
        ChibiBounds.Gesture g = b.new Gesture();
        g.down(330, 330);
        g.multiple();
        g.pinch(20);
        g.pinch(40);
        assertEquals(108, b.width);
        assertEquals(76, b.height);
        assertArrayEquals(new double[]{1, .5, 1}, b.placement(), 0);
        assertFalse(g.up(330, 330, 8, 115, 500));
    }
}
