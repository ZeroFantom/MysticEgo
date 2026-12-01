package ru.isdarkline.mysticego;
import org.junit.Test;
import static org.junit.Assert.*;
public class PasskeyWebViewTest {
    @Test public void exactReleaseSignerRequired(){
        String expected="A".repeat(64);
        assertTrue(PasskeyWebView.approved(expected,expected,"ru.isdarkline.mysticego"));
        assertFalse(PasskeyWebView.approved("",expected,"ru.isdarkline.mysticego"));
        assertFalse(PasskeyWebView.approved(expected,"B".repeat(64),"ru.isdarkline.mysticego"));
        assertFalse(PasskeyWebView.approved(expected,expected,"ru.isdarkline.mysticego.debug"));
        assertFalse(PasskeyWebView.approved(expected.toLowerCase(),expected,"ru.isdarkline.mysticego"));
    }
}
