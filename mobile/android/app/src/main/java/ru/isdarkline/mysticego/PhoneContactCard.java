package ru.isdarkline.mysticego;

import java.util.LinkedHashSet;
import java.util.List;

/** Minimal interoperable vCard: name and number only, with no extra device data. */
final class PhoneContactCard {
    private PhoneContactCard(){}
    static boolean validNumber(String value){return value!=null&&value.matches("[+]?[0-9]{1,20}");}
    static String encode(String name,String number){
        return encode(name,java.util.Collections.singletonList(number));
    }

    /** One Android contact, including additional numbers in their original order. */
    static String encode(String name,List<String> numbers){
        if(numbers==null || numbers.isEmpty())throw new IllegalArgumentException("Missing phone number");
        LinkedHashSet<String> unique=new LinkedHashSet<>();
        for(String number:numbers){
            if(!validNumber(number))throw new IllegalArgumentException("Invalid phone number");
            unique.add(number);
        }
        String safe=name==null?"":name.trim();
        if(safe.isEmpty())safe=unique.iterator().next();
        if(safe.length()>100||safe.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid contact name");
        safe=safe.replace("\\","\\\\").replace(";","\\;").replace(",","\\,");
        StringBuilder card=new StringBuilder("BEGIN:VCARD\r\nVERSION:3.0\r\n");
        appendLine(card,"FN:"+safe);
        appendLine(card,"N:"+safe+";;;;");
        for(String number:unique)card.append("TEL;TYPE=VOICE:").append(number).append("\r\n");
        return card.append("END:VCARD\r\n").toString();
    }

    // Count encoded bytes, including the space that starts a continuation line.
    private static void appendLine(StringBuilder card,String line){
        int count=0;
        for(int i=0;i<line.length();){
            int cp=line.codePointAt(i);
            int bytes=cp<0x80?1:cp<0x800?2:cp<0x10000?3:4;
            if(count+bytes>75){card.append("\r\n ");count=1;}
            card.appendCodePoint(cp);
            i+=Character.charCount(cp);
            count+=bytes;
        }
        card.append("\r\n");
    }
}
