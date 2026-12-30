package ru.isdarkline.mysticego;

import java.util.Objects;

/** Deliberately excludes withheld numbers, SIP URI display tricks and MMI codes. */
final class CallerPolicy {
    private CallerPolicy(){}
    static String telephone(boolean visible,boolean locked,String scheme,String number){
        if(!visible||locked||!"tel".equals(scheme)||number==null||number.length()>48)return null;
        String cleaned=number.replaceAll("[ ().-]","");
        return PhoneContactCard.validNumber(cleaned)?cleaned:null;
    }
    static String label(String value){
        if(value==null)return "";
        String safe=value.replaceAll("[\\p{Cc}\\p{Cf}]"," ").trim();
        if(safe.length()<=80)return safe;
        return safe.substring(0,Character.isHighSurrogate(safe.charAt(79))?79:80);
    }
    static boolean sameNumber(String number,String stored,String normalized){
        if(number==null)return false;
        return Objects.equals(number,telephone(true,false,"tel",stored))||
            Objects.equals(number,telephone(true,false,"tel",normalized));
    }
    static boolean reveal(boolean started,boolean allowed,boolean locked,boolean hasContacts){
        return started&&allowed&&!locked&&hasContacts;
    }
}
