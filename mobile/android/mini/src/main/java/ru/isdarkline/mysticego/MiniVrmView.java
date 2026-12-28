package ru.isdarkline.mysticego;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Отдельный WebView для встроенной сцены. Процесс и разрешения UID общие
 * с клиентом MysticEgo. В этом WebView нет JavaScript-моста к Android или Audit,
 * сетевые загрузки отключены, а обработчик ресурсов выдаёт только файлы сцены и выбранную VRM.
 * Авторизованные страницы Audit здесь не открываются.
 */
@SuppressLint("ViewConstructor") // Created only by the owner activity, never inflated from XML.
final class MiniVrmView extends WebView {
    interface Listener {
        void onFrame(int play, double phaseSeconds);
        void onFailure();
    }

    private static final String ORIGIN = "https://mini.mysticego.invalid";
    private static final String SCRIPT = ORIGIN + "/mini.js";
    private static final String STYLE = ORIGIN + "/mini.css";
    private static final String MODEL = ORIGIN + "/model.vrm";
    private static final String CSP = "default-src 'none'; script-src 'self'; style-src 'self'; "
        + "connect-src 'self' blob: data:; img-src blob: data:; worker-src 'none'; "
        + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    private static final Pattern FRAME = Pattern.compile("frame:([0-9]{1,10}):([0-9]{1,4}(?:\\.[0-9]{1,3})?)");
    private final AssetManager assets;
    private final String page;
    private final File model;
    private Listener listener;
    // The WebView resource interceptor runs on a different thread.
    private volatile boolean disposed, failed;
    private boolean ready, rendererGone;
    private int currentPlay = -1;
    private String latest;

    @SuppressLint("SetJavaScriptEnabled") // Only the packaged renderer, under CSP, can run.
    MiniVrmView(Activity activity, File model, Listener listener) {
        super(activity);
        this.listener = listener;
        this.model = model;
        assets = activity.getAssets();
        page = ORIGIN + "/index.html" + (model == null ? "" : "?model=local");

        setBackgroundColor(Color.TRANSPARENT);
        setSaveEnabled(false);
        setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        setVerticalScrollBarEnabled(false);
        setHorizontalScrollBarEnabled(false);
        setOverScrollMode(OVER_SCROLL_NEVER);
        setLongClickable(false);
        WebSettings settings = getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptEnabled(true);
        // Keep the main Audit WebView's cookies and permissions untouched.
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false);
        setDownloadListener((url, agent, disposition, mime, length) -> {});
        setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                callback.onReceiveValue(null);
                return true;
            }
            @Override public void onReceivedTitle(WebView view, String title) {
                if (!disposed && !failed && page.equals(view.getUrl())) receive(title);
            }
        });
        setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true; // No user, iframe, script or intent navigation.
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (disposed || failed) return;
                ready = false;
                if (!page.equals(url)) {
                    view.stopLoading();
                    fail();
                }
            }
            @Override public void onPageFinished(WebView view, String url) {
                // A fast local script may set its title before the first URL commits.
                if (!ready && !failed && !disposed && page.equals(url) && page.equals(view.getUrl()))
                    receive(view.getTitle());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return resource(request);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (required(request)) fail();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                                      WebResourceResponse response) {
                if (required(request)) fail();
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererGone = true;
                try { fail(); } finally { dispose(); }
                return true;
            }
        });
        loadUrl(page);
    }

    private boolean required(WebResourceRequest request) {
        String url = request.getUrl().toString();
        return request.isForMainFrame() || SCRIPT.equals(url) || STYLE.equals(url) || (model != null && MODEL.equals(url));
    }

    private static WebResourceResponse response(String mime, InputStream data) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", CSP);
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Cache-Control", "no-store");
        headers.put("X-DNS-Prefetch-Control", "off");
        headers.put("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
        String charset = mime.startsWith("text/") ? "UTF-8" : null;
        return new WebResourceResponse(mime, charset, 200, "OK", headers, data);
    }

    private WebResourceResponse resource(WebResourceRequest request) {
        // No path from JS is ever resolved against the filesystem. Never return
        // null here, which would let WebView fall back to a normal URL loader.
        if (!disposed && !failed && "GET".equals(request.getMethod()) && !request.isRedirect()) {
            String url = request.getUrl().toString();
            try {
                if (request.isForMainFrame()) {
                    if (page.equals(url)) return response("text/html", assets.open("mini/index.html"));
                } else {
                    if (SCRIPT.equals(url)) return response("text/javascript", assets.open("mini/mini.js"));
                    if (STYLE.equals(url)) return response("text/css", assets.open("mini/mini.css"));
                    if (model != null && MODEL.equals(url) && model.isFile())
                        return response("model/gltf-binary", new FileInputStream(model));
                }
            } catch (IOException | SecurityException ignored) {
                // A missing model or asset is reported as an HTTP error, without a local path.
            }
        }
        WebResourceResponse denied = response("text/plain", new ByteArrayInputStream(new byte[0]));
        denied.setStatusCodeAndReasonPhrase(403, "Forbidden");
        return denied;
    }

    void pose(String motion, String mood, double phaseSeconds, int play, boolean paused, int bpm) {
        if (disposed || failed || motion == null || mood == null || play < 0 ||
            !Double.isFinite(phaseSeconds) || phaseSeconds < 0 || phaseSeconds > 3600) return;
        // These exact literals are the only strings inserted into the script.
        switch (motion) {
            case "idle": case "wave": case "nod": case "sit": case "walk": case "dance": break;
            default: return;
        }
        switch (mood) {
            case "neutral": case "happy": case "sad": case "angry": case "surprised": break;
            default: return;
        }
        if (bpm == 0) bpm = 120;
        if (bpm < 50 || bpm > 200) return;
        currentPlay = play;
        latest = "window.miniPose({motion:'" + motion + "',mood:'" + mood +
            "',phaseSeconds:" + phaseSeconds + ",play:" + play + ",paused:" + paused + ",bpm:" + bpm + "})";
        sendPose();
    }

    private void sendPose() {
        if (ready && latest != null && !disposed && !failed && page.equals(getUrl()))
            evaluateJavascript(latest, null);
    }

    private void receive(String title) {
        if ("failed".equals(title)) {
            fail();
        } else if ("ready".equals(title)) {
            if (ready) return;
            ready = true;
            sendPose();
        } else if (ready && currentPlay >= 0 && title != null && title.length() <= 25) {
            Matcher frame = FRAME.matcher(title);
            if (!frame.matches()) return;
            long play = Long.parseLong(frame.group(1));
            double phase = Double.parseDouble(frame.group(2));
            if (play == currentPlay && phase <= 3600) listener.onFrame(currentPlay, phase);
        }
    }

    private void fail() {
        if (disposed || failed) return;
        failed = true;
        latest = null;
        listener.onFailure();
    }

    void dispose() {
        if (disposed) return;
        disposed = true;
        listener = null;
        latest = null;
        if (getParent() instanceof ViewGroup parent) parent.removeView(this);
        if (!rendererGone) stopLoading();
        destroy();
    }
}
