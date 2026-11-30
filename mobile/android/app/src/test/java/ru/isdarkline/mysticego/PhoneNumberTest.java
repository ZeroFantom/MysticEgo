package ru.isdarkline.mysticego;
import org.junit.Test;
import static org.junit.Assert.*;
public class PhoneNumberTest {
    @Test public void normalNumbersOnly(){
        assertTrue(PhoneActivity.validNumber("+46701234567"));
        assertTrue(PhoneActivity.validNumber("112"));
        for(String value:new String[]{null,"","*100#","tel:123","123;456","123\n","123,456","++123","123456789012345678901"})
            assertFalse(PhoneActivity.validNumber(value));
    }
}
