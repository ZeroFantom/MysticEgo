package ru.isdarkline.mysticego;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;

/** Stable private index. Neither the system lookup URI nor the owner's ID is a preference key. */
final class ContactLinkKey {
    private ContactLinkKey(){}
    private static String digest(String value){
        try{
            byte[] bytes=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        }catch(NoSuchAlgorithmException impossible){throw new AssertionError(impossible);}
    }
    static String prefix(String origin,String lookup){
        return digest(origin+"\0"+lookup)+".";
    }
    static String scoped(String origin,String lookup,String owner){
        String index=prefix(origin,lookup);
        return index+digest(index+owner);
    }
}
