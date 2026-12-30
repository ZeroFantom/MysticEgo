package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class CallerPolicyTest {
    @Test public void neitherDeviceLockNorRestrictedPresentationLeaks(){
        assertNull(CallerPolicy.telephone(true,true,"tel","+12025550110"));
        assertNull(CallerPolicy.telephone(false,false,"tel","+12025550110"));
        assertNull(CallerPolicy.telephone(true,false,"sip","+12025550110"));
        assertFalse(CallerPolicy.reveal(true,true,true,true));
        assertFalse(CallerPolicy.reveal(true,false,false,true));
        assertFalse(CallerPolicy.reveal(false,true,false,true));
        assertFalse(CallerPolicy.reveal(true,true,false,false));
        assertTrue(CallerPolicy.reveal(true,true,false,true));
    }
    @Test public void captionsCannotSpoofDirectionOrIntroduceControls(){
        assertEquals("А Б В",CallerPolicy.label(" А\u202eБ\nВ "));
        assertEquals("",CallerPolicy.label(null));
        assertEquals(79,CallerPolicy.label("А".repeat(79)+"😀").length());
    }
    @Test public void noCodesSuffixesOrPostDial(){
        for(String number:new String[]{null,"","*123#","911;4","123,45","123\n","+123456789012345678901","5550110@domain"})
            assertNull(CallerPolicy.telephone(true,false,"tel",number));
        assertEquals("+12025550110",CallerPolicy.telephone(true,false,"tel","+1 (202) 555-0110"));
        assertFalse(CallerPolicy.sameNumber("5550110","+12025550110",null));
        assertTrue(CallerPolicy.sameNumber("+12025550110","(202) 555-0110","+12025550110"));
        assertFalse(CallerPolicy.sameNumber(null,null,null));
    }
}
