package ru.isdarkline.mysticego;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

public class DarkIdentityCandidateProofTest {
    private final String owner="01234567-89ab-cdef-0123-456789abcdef", realm="test-auth";
    private final String fingerprint="a".repeat(64);
    private String payload(String kind,long expiry){return "mysticego.darkidentity.candidate.v1\n"+realm+"\n"+owner+"\n"+owner+"\n"+owner+"\n"+kind+"\n"+fingerprint+"\n"+"b".repeat(64)+"\n"+expiry;}
    private String encoded(String value){return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));}
    @Test public void acceptsExactCandidatePayload(){String data=payload("mobile",1060);assertArrayEquals(data.getBytes(StandardCharsets.UTF_8),DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000));}
    @Test public void deliveredProofBindsTargetAndRequest(){
        String data=payload("mobile-delivery",1060).replace("mysticego.darkidentity.candidate.v1","mysticego.darkidentity.delivery.v1")+"\n"+owner;
        assertArrayEquals(data.getBytes(StandardCharsets.UTF_8),DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000,true,owner,owner));
        String wrong="11111111-1111-1111-1111-111111111111";
        try{DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000,true,wrong,owner);fail("Wrong target");}catch(IllegalArgumentException expected){}
        try{DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000,true,owner,wrong);fail("Wrong request");}catch(IllegalArgumentException expected){}
        try{DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000,true);fail("Delivery accepted as manual presence");}catch(IllegalArgumentException expected){}
    }
    @Test public void presenceHasSeparatePurpose(){
        String data=payload("mobile-presence",1060).replace("mysticego.darkidentity.candidate.v1","mysticego.darkidentity.presence.v1");
        assertArrayEquals(data.getBytes(StandardCharsets.UTF_8),DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000,true));
        try{DarkIdentityCandidateProof.validate(encoded(data),realm,owner,fingerprint,1000);fail("Presence accepted as enrollment");}catch(IllegalArgumentException expected){}
        try{DarkIdentityCandidateProof.validate(encoded(payload("mobile",1060)),realm,owner,fingerprint,1000,true);fail("Enrollment accepted as presence");}catch(IllegalArgumentException expected){}
    }
    @Test public void refusesWrongPurposeBindingAndExpiry(){for(String invalid:new String[]{payload("darkring",1060),payload("mobile",999),payload("mobile",1121),payload("mobile",1060).replace(realm,"another"),payload("mobile",1060).replace(fingerprint,"c".repeat(64)),payload("mobile",1060)+"\nextra"}){try{DarkIdentityCandidateProof.validate(encoded(invalid),realm,owner,fingerprint,1000);fail("Accepted invalid challenge");}catch(IllegalArgumentException expected){}}}
}
