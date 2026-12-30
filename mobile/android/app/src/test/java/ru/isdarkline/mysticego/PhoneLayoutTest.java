package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

/** The dial pad shares the measured content area with the directory in portrait. */
public class PhoneLayoutTest {
    @Test public void sideBySideRequiresRoomForBothColumns(){
        assertFalse(PhoneUi.twoColumns(390,844));
        assertFalse(PhoneUi.twoColumns(420,360));
        assertTrue(PhoneUi.twoColumns(768,390));
        assertTrue(PhoneUi.twoColumns(1280,800));
    }

    @Test public void largeLabelsCanMoveToIndividualRows(){
        assertFalse(PhoneUi.separateActions(314,1f));
        assertTrue(PhoneUi.separateActions(314,1.75f));
        assertTrue(PhoneUi.separateActions(236,1.25f));
        assertFalse(PhoneUi.separateActions(640,2f));
    }

    @Test public void rotationAndInsetsBoundTheWholeDialPad(){
        assertEquals(320,PhoneUi.dockLimit(320,244,true));
        assertEquals(200,PhoneUi.dockLimit(200,244,false));
        assertEquals(244,PhoneUi.dockLimit(390,244,false));
        int available=780;
        int maximum=PhoneUi.dockLimit(available,244,false);
        assertTrue(maximum>=244);
        assertTrue(available-maximum>=300);
        assertEquals(maximum*2,PhoneUi.dockLimit(available*2,488,false));
    }
}
