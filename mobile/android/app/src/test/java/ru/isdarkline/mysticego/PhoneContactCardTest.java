package ru.isdarkline.mysticego;
import org.junit.Test;
import java.util.Arrays;
import java.nio.charset.StandardCharsets;
import static org.junit.Assert.*;
public class PhoneContactCardTest {
    @Test public void minimalCard(){
        String card=PhoneContactCard.encode("Анна, тест","+46701234567");
        assertTrue(card.contains("FN:Анна\\, тест\r\n"));
        assertTrue(card.contains("TEL;TYPE=VOICE:+46701234567\r\n"));
        assertTrue(card.endsWith("END:VCARD\r\n"));
    }
    @Test public void refusesInjectedFields(){
        for(String name:new String[]{"Name\nTEL:999","Name\rOther"}){
            try{PhoneContactCard.encode(name,"123");fail("control accepted");}catch(IllegalArgumentException expected){}
        }
        try{PhoneContactCard.encode("Name","123;456");fail("invalid number");}catch(IllegalArgumentException expected){}
    }
    @Test public void groupsUniqueNumbersInOrder(){
        String card=PhoneContactCard.encode("Тест",Arrays.asList("+12025550110","+12025550111","+12025550110"));
        assertEquals(1,card.split("BEGIN:VCARD",-1).length-1);
        assertEquals(1,card.split("END:VCARD",-1).length-1);
        assertEquals(2,card.split("TEL;TYPE=VOICE:",-1).length-1);
        assertTrue(card.contains("TEL;TYPE=VOICE:+12025550110\r\nTEL;TYPE=VOICE:+12025550111\r\n"));
        assertTrue(PhoneContactCard.encode("",Arrays.asList("123","456")).contains("FN:123\r\n"));
    }
    @Test public void secondaryNumbersCannotInjectFields(){
        for(String bad:new String[]{"",null,"123;456","123\r\nEMAIL:invalid"}){
            try{PhoneContactCard.encode("Тест",Arrays.asList("123",bad));fail("invalid second number");}
            catch(IllegalArgumentException expected){}
        }
    }
    @Test public void foldsLongUnicodeNamesWithoutSplittingCodePoints(){
        String name="Мария Тестовая ".repeat(5)+"😀";
        String card=PhoneContactCard.encode(name,"123");
        for(String line:card.split("\r\n"))assertTrue(line.getBytes(StandardCharsets.UTF_8).length<=75);
        assertTrue(card.replace("\r\n ","").contains("FN:"+name+"\r\n"));
    }
}
