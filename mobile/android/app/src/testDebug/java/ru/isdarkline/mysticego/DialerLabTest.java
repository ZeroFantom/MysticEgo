package ru.isdarkline.mysticego;
import org.junit.Test;
import static org.junit.Assert.*;
public class DialerLabTest {
 @Test public void onlyDtmfDigits(){
  for(char c:"0123456789*#".toCharArray())assertTrue(InCallLabService.validDigit(c));
  for(char c:new char[]{'+','A',',',';','\n','\u0000','９'})assertFalse(InCallLabService.validDigit(c));
 }
}
