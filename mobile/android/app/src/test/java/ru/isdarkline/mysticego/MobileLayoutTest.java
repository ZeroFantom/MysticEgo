package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class MobileLayoutTest {
    @Test public void adaptsColumnsToScreenAndTextScale() {
        assertEquals(2, MobileLayout.actionColumns(240, 1f));
        assertEquals(3, MobileLayout.actionColumns(320, 1f));
        assertEquals(3, MobileLayout.actionColumns(411, 1f));
        assertEquals(4, MobileLayout.actionColumns(420, 1f));
        assertEquals(7, MobileLayout.actionColumns(600, 1f));
        assertEquals(3, MobileLayout.actionColumns(600, 1.4f));
    }
}
