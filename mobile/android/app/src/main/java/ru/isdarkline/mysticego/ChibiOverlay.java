package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.AppOpsManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;
import java.util.function.BooleanSupplier;

/** One signed-in Audit page owns a single temporary Android overlay. No service or saved switch. */
final class ChibiOverlay {
    private final Activity activity;
    private final WebView web;
    private final BooleanSupplier audit;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AppOpsManager ops;
    private final AppOpsManager.OnOpChangedListener revoke;
    private WebMessagePort session;
    private AlertDialog prompt;
    private ChibiWindow window;
    private boolean watching;

    ChibiOverlay(Activity activity, WebView web, BooleanSupplier audit) {
        this.activity = activity;
        this.web = web;
        this.audit = audit;
        ops = activity.getSystemService(AppOpsManager.class);
        revoke = (op, pkg) -> main.post(() -> {
            if (watching && !Settings.canDrawOverlays(activity)) close();
        });
    }

    private boolean eligible() {
        return !activity.isFinishing() && !activity.isDestroyed() && !activity.isChangingConfigurations()
            && audit.getAsBoolean() && web.getVisibility() == View.VISIBLE && ChibiPolicy.auditPage(web.getUrl());
    }

    void request(String skin) {
        if (session != null || !eligible()) return;
        // An origin-targeted port exists only after a gesture in the main frame.
        // It can acknowledge this request or cancel it. It cannot grant permission or launch anything.
        try {
            WebMessagePort[] pair = web.createWebMessageChannel();
            session = pair[0];
            session.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort port, WebMessage message) {
                    if (pair[0] != session) return;
                    if ("ready".equals(message.getData()) && prompt == null && window == null
                            && eligible() && activity.hasWindowFocus()) {
                        confirm(skin);
                    } else close();
                }
            });
            web.postWebMessage(new WebMessage("mysticego-chibi-v1:" + skin,
                    new WebMessagePort[]{pair[1]}), Uri.parse(MobileRoutes.ORIGIN));
            main.postDelayed(() -> {
                if (session == pair[0] && prompt == null && window == null) close();
            }, 5000);
        } catch (IllegalStateException ex) { unavailable(); }
    }

    private void confirm(String skin) {
        boolean granted = Settings.canDrawOverlays(activity);
        prompt = new AlertDialog.Builder(activity)
            .setTitle("Чиби поверх приложений")
            .setMessage(granted
                ? "Сверните MysticEgo, чтобы увидеть чиби. Перетаскивайте фигурку, нажмите × для выключения. Другие приложения остаются приватными."
                : "Разрешите MysticEgo Mobile показ поверх других приложений в настройках Android. Затем вернитесь и снова нажмите «Поверх других приложений». Чиби не читает экран и не управляет приложениями.")
            .setPositiveButton(granted ? "Включить" : "Настройки Android", (d, which) -> {
                if (prompt != d || !eligible()) { close(); return; }
                if (!granted) {
                    close();
                    try {
                        activity.startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.fromParts("package", activity.getPackageName(), null)));
                    } catch (ActivityNotFoundException | SecurityException ex) { unavailable(); }
                    return;
                }
                try {
                    ops.startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, activity.getPackageName(), revoke);
                    watching = true;
                    if (!Settings.canDrawOverlays(activity)) { unavailable(); return; }
                    window = new ChibiWindow(activity, skin, this::close);
                    session.postMessage(new WebMessage("enabled"));
                    Toast.makeText(activity, "Сверните MysticEgo, чтобы увидеть чиби", Toast.LENGTH_SHORT).show();
                } catch (IllegalStateException | SecurityException ex) { unavailable(); }
            })
            .setNegativeButton("Отмена", null)
            .setOnDismissListener(d -> {
                if (d != prompt) return;
                prompt = null;
                if (window == null) close();
            }).create();
        prompt.show();
    }

    void leaveApp() {
        if (window == null || !eligible() || !Settings.canDrawOverlays(activity)) { close(); return; }
        if (!window.show()) unavailable();
    }

    void returnToApp() {
        if (window == null) return;
        window.hide();
        if (!eligible() || !Settings.canDrawOverlays(activity)) close();
    }

    private void unavailable() {
        close();
        Toast.makeText(activity, "Не удалось включить чиби поверх приложений", Toast.LENGTH_SHORT).show();
    }

    void close() {
        if (window != null) { window.hide(); window = null; }
        if (watching) { watching = false; ops.stopWatchingMode(revoke); }
        if (prompt != null) { prompt.dismiss(); prompt = null; }
        if (session != null) {
            WebMessagePort previous = session;
            session = null;
            try { previous.postMessage(new WebMessage("closed")); }
            catch (IllegalStateException ignored) { /* Page already unloaded. */ }
            previous.close();
        }
    }
}
