package ru.isdarkline.mysticego;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.UUID;

final class DarkIdentityCandidateProof {
    private static final String PROTOCOL="mysticego.darkidentity.candidate.v1";
    private static final String PRESENCE_PROTOCOL="mysticego.darkidentity.presence.v1";
    static boolean validOwner(String value){
        try{return value!=null&&UUID.fromString(value).toString().equals(value)&&!value.equals("00000000-0000-0000-0000-000000000000");}
        catch(IllegalArgumentException e){return false;}
    }
    static boolean validRealm(String value){return value!=null&&value.matches("[A-Za-z0-9._:-]{1,128}");}
    static String fingerprint(byte[] key)throws Exception{
        byte[] hash=MessageDigest.getInstance("SHA-256").digest(key);
        StringBuilder result=new StringBuilder(64);for(byte b:hash)result.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return result.toString();
    }
    static byte[] validate(String encoded,String realm,String owner,String fingerprint,long now){
        return validate(encoded,realm,owner,fingerprint,now,false);
    }
    static byte[] validate(String encoded,String realm,String owner,String fingerprint,long now,boolean presence){
        return validate(encoded,realm,owner,fingerprint,now,presence,null,null);
    }
    static byte[] validate(String encoded,String realm,String owner,String fingerprint,long now,boolean presence,String target,String requestId){
        boolean delivery=target!=null;
        if(delivery&&(!presence||!validOwner(target)||!validOwner(requestId)))throw new IllegalArgumentException("Invalid delivery binding");
        if(encoded==null||encoded.length()>2048||!validOwner(owner)||!validRealm(realm)||fingerprint==null||!fingerprint.matches("[a-f0-9]{64}"))throw new IllegalArgumentException("Invalid challenge");
        byte[] bytes=Base64.getDecoder().decode(encoded);
        if(!Base64.getEncoder().encodeToString(bytes).equals(encoded))throw new IllegalArgumentException("Invalid encoding");
        String[] fields=new String(bytes,StandardCharsets.UTF_8).split("\n",-1);
        if(fields.length!=(delivery?10:9)||!(delivery?"mysticego.darkidentity.delivery.v1":presence?PRESENCE_PROTOCOL:PROTOCOL).equals(fields[0])||!realm.equals(fields[1])||!owner.equals(fields[2])||!validOwner(fields[3])||!validOwner(fields[4])||!(delivery?"mobile-delivery":presence?"mobile-presence":"mobile").equals(fields[5])||!fingerprint.equals(fields[6])||!fields[7].matches("[a-f0-9]{64}")||!fields[8].matches("[0-9]{1,12}"))throw new IllegalArgumentException("Challenge mismatch");
        if(delivery&&(!target.equals(fields[9])||!requestId.equals(fields[4])))throw new IllegalArgumentException("Wrong delivery target or request");
        long expiry=Long.parseLong(fields[8]);if(expiry<=now||expiry-now>120)throw new IllegalArgumentException("Expired or invalid time");
        return bytes;
    }
}
