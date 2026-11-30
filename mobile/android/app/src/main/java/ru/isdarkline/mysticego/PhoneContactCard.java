package ru.isdarkline.mysticego;

/** Minimal interoperable vCard: name and number only, with no extra device data. */
final class PhoneContactCard {
    private PhoneContactCard(){}
    static boolean validNumber(String value){return value!=null&&value.matches("[+]?[0-9]{1,20}");}
    static String encode(String name,String number){
        if(!validNumber(number))throw new IllegalArgumentException("Invalid phone number");
        String safe=name==null?"":name.trim();
        if(safe.isEmpty())safe=number;
        if(safe.length()>100||safe.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid contact name");
        safe=safe.replace("\\","\\\\").replace(";","\\;").replace(",","\\,");
        return "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:"+safe+"\r\nN:"+safe+";;;;\r\nTEL;TYPE=VOICE:"+number+"\r\nEND:VCARD\r\n";
    }
}
