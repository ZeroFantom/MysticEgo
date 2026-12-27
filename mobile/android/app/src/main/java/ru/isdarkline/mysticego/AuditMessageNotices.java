package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.webkit.WebView;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import java.util.function.Supplier;

/** One generic notice for live, minimized Audit. No service, credentials or message contents. */
final class AuditMessageNotices {
    static final String CHANNEL = "messages";
    private static final String BRIDGE = "MysticEgoAuditNotices";
    private static final int NOTICE = 7041;
    private final AuditNoticePolicy policy = new AuditNoticePolicy();
    private final Activity host;
    private final NotificationManager manager;
    private final Handler checks = new Handler(Looper.getMainLooper());
    private boolean stopped;

    AuditMessageNotices(Activity host, WebView web, Supplier<String> workspace) {
        this.host = host;
        manager = host.getSystemService(NotificationManager.class);
        try {
            if (manager == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                status("unsupported");
                return;
            }
            WebViewCompat.addWebMessageListener(web, BRIDGE, Collections.singleton(MobileRoutes.ORIGIN),
                (view, message, origin, mainFrame, reply) -> {
                    if (view != web || host.isFinishing() || host.isDestroyed() ||
                        message.getType() != WebMessageCompat.TYPE_STRING ||
                        (message.getPorts() != null && message.getPorts().length != 0)) return;
                    switch (policy.accept(mainFrame, origin.toString(), workspace.get(), view.getUrl(), message.getData())) {
                        case RESET: clear(); break;
                        case MESSAGE: post(); break;
                        default: break;
                    }
                });
        } catch (RuntimeException | LinkageError unavailable) {
            status("unsupported");
        }
    }

    void setStopped(boolean value) {
        stopped = value;
        if (!value) clear();
    }

    void reset() {
        policy.reset();
        clear();
    }

    private void clear() {
        checks.removeCallbacksAndMessages(null);
        if (manager != null) manager.cancel(BRIDGE, NOTICE);
    }

    private void post() {
        try {
            ActivityManager.RunningAppProcessInfo process = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(process);
            if (!stopped || process.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE) {
                status("foreground");
                return;
            }
            KeyguardManager keyguard = host.getSystemService(KeyguardManager.class);
            PowerManager power = host.getSystemService(PowerManager.class);
            if (keyguard == null || keyguard.isKeyguardLocked() || keyguard.isDeviceLocked() ||
                power == null || !power.isInteractive()) {
                status("locked");
                return;
            }
            NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
            if ((Build.VERSION.SDK_INT >= 33 && host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) || !manager.areNotificationsEnabled() ||
                channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                status("blocked");
                return;
            }
            Intent open = new Intent(host, MainActivity.class).setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse("mysticego://open/audit-notifications"))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent target = PendingIntent.getActivity(host, NOTICE, open, PendingIntent.FLAG_IMMUTABLE);
            long when = System.currentTimeMillis();
            Notification notice = new Notification.Builder(host, CHANNEL)
                .setSmallIcon(R.drawable.nav_chat)
                .setContentTitle("MysticEgo · Audit")
                .setContentText("Есть новые сообщения")
                .setContentIntent(target)
                .setVisibility(Notification.VISIBILITY_SECRET)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setWhen(when)
                .build();
            manager.notify(BRIDGE, NOTICE, notice);
            if (BuildConfig.DEBUG) {
                checks.removeCallbacksAndMessages(null);
                checks.postDelayed(() -> verify(when), 500);
            }
        } catch (SecurityException unavailable) {
            status("blocked");
        }
    }

    private void verify(long when) {
        try {
            for (StatusBarNotification item : manager.getActiveNotifications()) {
                if (item.getId() == NOTICE && BRIDGE.equals(item.getTag()) &&
                    CHANNEL.equals(item.getNotification().getChannelId()) && item.getNotification().when == when) {
                    status("active");
                    return;
                }
            }
            status("not-active");
        } catch (SecurityException unavailable) {
            status("unavailable");
        }
    }

    private static void status(String result) {
        if (BuildConfig.DEBUG) Log.i(BRIDGE, result);
    }
}
