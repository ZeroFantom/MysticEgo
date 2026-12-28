package ru.isdarkline.mysticego;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Only invoked through explicit immutable PendingIntents. No service startup or activity trampoline. */
public final class CallActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent intent){
        InCallLabService service=InCallLabService.current;
        if(service!=null&&intent!=null)service.notificationAction(intent.getAction());
    }
}
