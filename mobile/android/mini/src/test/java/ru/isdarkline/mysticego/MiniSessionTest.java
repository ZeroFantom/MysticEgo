package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class MiniSessionTest {
    @Test public void noAutomaticOverlayOrResurrectionAfterReturn() {
        MiniSession s = new MiniSession();
        s.enter();
        assertFalse(s.request(true));
        int id = s.nextPose();
        assertTrue(s.frame(id));
        assertFalse(s.leave(true, true));
        s.enter();
        assertFalse(s.request(false));
        assertFalse(s.leave(true, true));
        s.enter();
        assertTrue(s.request(true));
        assertTrue(s.leave(true, true));
        assertTrue(s.visible());
        s.enter();
        assertFalse(s.visible());
        assertFalse(s.leave(true, true));
        assertFalse(s.request(true));
    }

    @Test public void staleFramesAndLostPermissionCannotMountTheWindow() {
        MiniSession s = new MiniSession();
        s.enter();
        int old = s.nextPose(), fresh = s.nextPose();
        assertFalse(s.frame(old));
        assertFalse(s.request(true));
        assertTrue(s.frame(fresh));
        assertTrue(s.request(true));
        assertFalse(s.leave(true, false));
        s.enter();
        assertTrue(s.request(true));
        assertFalse(s.leave(false, true));
        s.enter();
        assertTrue(s.request(true));
        assertTrue(s.leave(true, true));
        s.stop();
        assertFalse(s.visible());
    }

    @Test public void transferDoesNotEnableOverlayAndCannotBeReplayed() {
        String code = "ME1;1700000000000;dance;happy;7000;120;1;750;500;1000;scout";
        MiniSession s = new MiniSession();
        assertFalse(s.accept(code, 1700000000500L));
        s.enter();
        assertTrue(s.accept(code, 1700000000500L));
        assertFalse(s.leave(true, true));
        s.enter();
        assertFalse(s.accept(code, 1700000000600L));
        assertThrows(IllegalArgumentException.class, () -> s.accept(code, 1700000120001L));
    }
}
