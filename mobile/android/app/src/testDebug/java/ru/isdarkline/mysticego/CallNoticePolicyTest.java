package ru.isdarkline.mysticego;

import static android.telecom.Call.*;
import static ru.isdarkline.mysticego.CallNoticePolicy.Action.*;
import static org.junit.Assert.*;
import org.junit.Test;

public class CallNoticePolicyTest {
    @Test public void delayedRejectCannotDisconnectOrActOnCallWaiting(){
        CallNoticePolicy entry=new CallNoticePolicy("first",STATE_RINGING);
        String reject=entry.key(REJECT);
        assertNull(entry.consume(reject,"second",STATE_RINGING));
        assertNull(entry.consume(reject,"first",STATE_ACTIVE));
        assertNull(entry.consume(reject,null,STATE_RINGING));
        assertNull(entry.consume(reject,"first",STATE_DISCONNECTED));
        assertNull(entry.consume("REJECT","first",STATE_RINGING));
        assertNull(entry.consume(null,"first",STATE_RINGING));
        assertEquals(REJECT,entry.consume(reject,"first",STATE_RINGING));
    }

    @Test public void buttonsAreOneShotAndMutuallyExclusive(){
        CallNoticePolicy entry=new CallNoticePolicy("a",STATE_RINGING);
        String yes=entry.key(ANSWER),no=entry.key(REJECT);
        assertEquals(ANSWER,entry.consume(yes,"a",STATE_RINGING));
        assertNull(entry.consume(yes,"a",STATE_RINGING));
        assertNull(entry.consume(no,"a",STATE_RINGING));
        assertNull(new CallNoticePolicy("a",STATE_RINGING).consume(yes,"a",STATE_RINGING));
    }

    @Test public void hangUpOnlyForExactCurrentCallAndPhase(){
        CallNoticePolicy entry=new CallNoticePolicy("a",STATE_ACTIVE);
        String end=entry.key(HANG_UP);
        assertNull(entry.consume(end,"b",STATE_ACTIVE));
        assertNull(entry.consume(end,"a",STATE_HOLDING));
        assertNull(entry.consume(end,"a",STATE_DISCONNECTING));
        assertEquals(HANG_UP,entry.consume(end,"a",STATE_ACTIVE));
        assertFalse(CallNoticePolicy.allowed(HANG_UP,STATE_RINGING));
        assertFalse(CallNoticePolicy.allowed(ANSWER,STATE_DIALING));
        assertFalse(CallNoticePolicy.allowed(REJECT,STATE_HOLDING));
    }

    @Test public void callWaitingTakesPrecedenceAndEndedCallsAreNotLive(){
        assertTrue(CallNoticePolicy.priority(STATE_RINGING)<CallNoticePolicy.priority(STATE_ACTIVE));
        assertTrue(CallNoticePolicy.priority(STATE_RINGING)<CallNoticePolicy.priority(STATE_DIALING));
        assertTrue(CallNoticePolicy.priority(STATE_ACTIVE)<CallNoticePolicy.priority(STATE_HOLDING));
        assertFalse(CallNoticePolicy.live(STATE_DISCONNECTING));
        assertFalse(CallNoticePolicy.live(STATE_DISCONNECTED));
    }
}
