package ru.isdarkline.mysticego;

import android.telecom.Call;
import java.util.UUID;

/** A single notification generation, without caller identity or a persistent call identifier. */
final class CallNoticePolicy {
    enum Action { ANSWER, REJECT, HANG_UP }
    private final String nonce="ru.isdarkline.mysticego.CALL."+UUID.randomUUID()+".";
    private final String token;
    private final int state;
    private boolean consumed;

    CallNoticePolicy(String token,int state){
        this.token=token;
        this.state=state;
    }

    static boolean live(int state){
        return state!=Call.STATE_DISCONNECTED&&state!=Call.STATE_DISCONNECTING;
    }

    static boolean dialing(int state){
        return state==Call.STATE_DIALING||state==Call.STATE_CONNECTING||state==Call.STATE_SELECT_PHONE_ACCOUNT;
    }

    static int priority(int state){
        if(state==Call.STATE_RINGING)return 0;
        if(dialing(state))return 1;
        if(state==Call.STATE_ACTIVE)return 2;
        if(state==Call.STATE_HOLDING)return 3;
        return 4;
    }

    static boolean allowed(Action action,int state){
        if(action==Action.HANG_UP)
            return state==Call.STATE_ACTIVE||state==Call.STATE_HOLDING||dialing(state)||state==Call.STATE_NEW;
        return (action==Action.ANSWER||action==Action.REJECT)&&state==Call.STATE_RINGING;
    }

    String key(Action action){
        if(!allowed(action,state))throw new IllegalArgumentException();
        return nonce+action.name();
    }

    boolean matches(String current,int currentState){
        return token!=null&&token.equals(current)&&state==currentState&&live(state);
    }

    Action consume(String key,String current,int currentState){
        if(consumed||!matches(current,currentState))return null;
        for(Action action:Action.values()){
            if(allowed(action,state)&&key(action).equals(key)){
                consumed=true; // Also invalidates the other button until Telecom reports the result.
                return action;
            }
        }
        return null;
    }
}
