package ru.isdarkline.mysticego;
import org.junit.Test;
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
}
