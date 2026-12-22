package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** Read-only organizational workspace. This non-exported activity runs in a dedicated process. */
public final class MobileWorkplaceActivity extends Activity {
    private static boolean isolated;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private ConnectivityManager networks;
    private Network network;
    private ConnectivityManager.NetworkCallback listener;
    private TextView status;
    private Button connect;
    private WebView work;
    private boolean closed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT < 28) {
            TextView reason = new TextView(this);
            reason.setText("Для отдельной рабочей сессии нужен Android 9 или новее.");
            setContentView(reason);
            return;
        }
        if (!isolated) {
            WebView.setDataDirectorySuffix("workplace");
            isolated = true;
        }
        networks = (ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int inset = Math.round(20 * getResources().getDisplayMetrics().density);
        layout.setPadding(inset, inset, inset, inset);
        status = new TextView(this);
        status.setText("Введите персональный ключ привязки телефона, выданный администратором Local. Адрес площадки проверит Orchestra.");
        layout.addView(status);
        EditText key = new EditText(this);
        key.setSingleLine();
        key.setSaveEnabled(false);
        key.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        key.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setHint("Ключ рабочего телефона");
        layout.addView(key);
        connect = new Button(this);
        connect.setText("Проверить площадку");
        layout.addView(connect);
        setContentView(layout);
        connect.setOnClickListener(v -> {
            String secret = key.getText().toString().trim();
            key.setText("");
            network = networks.getActiveNetwork();
            if (!MobileWorkplaceProfile.validKey(secret) || !onLan()) {
                status.setText("Проверьте ключ и подключение к рабочей сети Local.");
                return;
            }
            connect.setEnabled(false);
            status.setText("Проверяем привязку…");
            worker.execute(() -> {
                try {
                    Site site = resolve(secret);
                    runOnUiThread(() -> {
                        if (closed || isFinishing()) return;
                        connect.setEnabled(true);
                        if (!onLan()) {status.setText("Рабочая сеть недоступна."); return;}
                        new AlertDialog.Builder(this).setTitle("Войти в рабочий аккаунт?")
                            .setMessage("Orchestra подтвердила площадку " + site.origin + ". Рабочий сеанс откроется отдельно от личного Audit.")
                            .setPositiveButton("Продолжить", (d,w) -> open(site, secret))
                            .setNegativeButton("Отмена", null).show();
                    });
                } catch (Exception unavailable) {
                    runOnUiThread(() -> { if (!closed) {connect.setEnabled(true);status.setText("Orchestra не подтвердила привязку. Проверьте ключ и доступ к сети.");} });
                }
            });
        });
    }

    private static final class Site {
        final String origin;
        final java.util.UUID id;
        Site(String origin, java.util.UUID id) { this.origin = origin; this.id = id; }
    }

    private Site resolve(String secret) throws Exception {
        byte[] query = JSONObject.quote(MobileWorkplaceProfile.locator(secret)).getBytes(StandardCharsets.US_ASCII);
        URL url = new URL(MobileRoutes.ORIGIN + "/api/v1/mobile-site-membership/resolve");
        HttpsURLConnection request = (HttpsURLConnection)network.openConnection(url);
        try {
            request.setRequestMethod("POST");
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setConnectTimeout(5000);
            request.setReadTimeout(5000);
            request.setDoOutput(true);
            request.setRequestProperty("Content-Type", "application/json");
            request.setFixedLengthStreamingMode(query.length);
            try (java.io.OutputStream output = request.getOutputStream()) {output.write(query);}
            if (request.getResponseCode() != 200) throw new IOException("Discovery unavailable");
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = request.getInputStream()) {
                byte[] chunk = new byte[512]; int n;
                while ((n = in.read(chunk)) != -1) {
                    if (n + buffer.size() > 2048) throw new IOException("Invalid profile");
                    buffer.write(chunk, 0, n);
                }
            }
            JSONObject profile = new JSONObject(buffer.toString("UTF-8"));
            String origin = profile.getString("origin");
            if (!MobileWorkplaceProfile.trustedOrigin(origin)) throw new IOException("Invalid Local origin");
            return new Site(origin, java.util.UUID.fromString(profile.getString("localId")));
        } finally { request.disconnect(); }
    }

    private boolean onLan() {
        if (network == null || !network.equals(networks.getActiveNetwork())) return false;
        NetworkCapabilities caps = networks.getNetworkCapabilities(network);
        return caps != null && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }

    private void open(Site site, String secret) {
        if (closed || !onLan()) {finish(); return;}
        String origin = site.origin;
        listener = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network current) {check();}
            @Override public void onLost(Network previous) {check();}
            @Override public void onCapabilitiesChanged(Network current, NetworkCapabilities caps) {check();}
            private void check() {runOnUiThread(() -> {if (!closed && !onLan()){close();finish();}});}
        };
        networks.registerDefaultNetworkCallback(listener);
        work = new WebView(this);
        work.setSaveEnabled(false);
        work.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings = work.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        work.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
                return !MobileWorkplaceProfile.sameOrigin(origin, r.getUrl().toString())
                    || !"/mobile-workplace".equals(r.getUrl().getPath());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
                if (MobileWorkplaceProfile.sameOrigin(origin, r.getUrl().toString())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(work);
        WebStorage.getInstance().deleteAllData();
        work.clearCache(true);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptThirdPartyCookies(work, false);
        cookies.removeAllCookies(removed -> {
            if (closed) return;
            cookies.setCookie(origin, "__Secure-MysticWorkBinding=" + secret
                + "; Secure; HttpOnly; SameSite=Strict; Path=/api/v1/mobile-workplace", accepted -> {
                if (closed) return;
                if (accepted && onLan()) work.loadUrl(origin + "/mobile-workplace?local=" + site.id);
                else {close();finish();}
            });
        });
    }

    private void close() {
        if (closed) return;
        closed = true;
        if (listener != null) networks.unregisterNetworkCallback(listener);
        if (work != null) {
            work.stopLoading();
            setContentView(new TextView(this));
            work.destroy();
            work = null;
            WebStorage.getInstance().deleteAllData();
            CookieManager.getInstance().removeAllCookies(null);
        }
        worker.shutdownNow();
    }
    @Override protected void onStop(){super.onStop();close();finish();}
    @Override protected void onDestroy(){close();super.onDestroy();}
}
