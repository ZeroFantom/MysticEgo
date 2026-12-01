package ru.isdarkline.mysticego;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import android.graphics.Bitmap;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ScrollView;
import android.content.pm.PackageManager;
import android.Manifest;
import android.app.ActivityManager;
import android.os.StatFs;
import android.util.DisplayMetrics;
import java.util.Locale;
import android.widget.LinearLayout;
import android.widget.GridLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

/** Minimal Android client. Auth remains inside the trusted first-party web application. */
public final class MainActivity extends ComponentActivity {
    private WebView web;
    private RiftWifi rift;
    private static final int RIFT_PERMISSION=312;
    private TextView workspaceTitle;
    private String workspace=MobileWorkspace.AUDIT;
    private static final String INIT_VERSION = "mobile-init-1";
    private static final int CAMERA_REQUEST = 310;
    private CheckBox initAcceptance;
    private Button initCamera;
    private boolean cameraReviewed;
    private PermissionRequest mediaRequest;
    private android.app.AlertDialog localActionDialog;
    private long lastLocalAction;
    private String[] mediaResources;
    private String mediaPage;
    private boolean mediaRuntimePending;
    private static final int MEDIA_REQUEST=311;
    private static final String RELEASES = "https://github.com/ZeroFantom/MysticEgo/releases";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        rift=new RiftWifi(this,()->web);
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(web!=null&&web.canGoBack())web.goBack();
                else {setEnabled(false);try{getOnBackPressedDispatcher().onBackPressed();}finally{setEnabled(true);}}
            }
        });
        if (!initialized()) { showInitialization(); return; }
        showWorkspace();
    }

    private boolean initialized() {
        return INIT_VERSION.equals(getPreferences(MODE_PRIVATE).getString("initialization_version", ""));
    }

    private String deviceReport() {
        DisplayMetrics screen = getResources().getDisplayMetrics();
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        ((ActivityManager)getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(memory);
        StatFs storage = new StatFs(getFilesDir().getAbsolutePath());
        return "Устройство: " + Build.MANUFACTURER + " " + Build.MODEL + "\nAndroid: " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")\nПатч безопасности: " + Build.VERSION.SECURITY_PATCH + "\nCPU ABI: " + String.join(", ", Build.SUPPORTED_ABIS) + "\nЭкран: " + screen.widthPixels + " × " + screen.heightPixels + " px, " + screen.densityDpi + " dpi\nПамять: " + memory.totalMem / 1048576 + " МиБ\nДоступно для приложения: " + storage.getAvailableBytes() / 1048576 + " МиБ\nЯзык: " + Locale.getDefault().toLanguageTag() + "\nВерсия приложения: " + appVersion();
    }

    private String appVersion() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException ex) { return "unknown"; }
    }

    private void showInitialization() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.rgb(23, 19, 39));
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(24), dp(48), dp(24), dp(36));
        TextView title = new TextView(this);title.setText("MysticEgo Mobile\nПервая инициализация");title.setTextSize(26);title.setTextColor(Color.WHITE);layout.addView(title);
        TextView description = new TextView(this);description.setText("Проверьте профиль устройства и условия. Техническая диагностика ниже остаётся на телефоне; серверу при входе передаются тип клиента, версия Android и название модели из User-Agent. Камера нужна только для QR; отказаться можно без потери обычного входа. Другие разрешения не запрашиваются, пока соответствующие функции не реализованы. Системные разрешения можно отозвать в настройках Android.\n\n" + deviceReport());description.setTextColor(Color.rgb(224,218,244));description.setTextSize(15);description.setPadding(0,dp(20),0,dp(20));layout.addView(description);
        initAcceptance = new CheckBox(this);initAcceptance.setText("Я ознакомился с назначением технических данных и разрешений приложения. При регистрации отдельно принимаются условия сервиса, политика обработки данных и лицензия.");initAcceptance.setTextColor(Color.WHITE);layout.addView(initAcceptance);
        cameraReviewed = checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED;
        initCamera = button(cameraReviewed?"Камера: разрешена":"Разрешить камеру для QR", "Camera permission", () -> requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_REQUEST));layout.addView(initCamera);
        Button skip=button("Без камеры", "Skip optional camera", () -> {cameraReviewed=true;initCamera.setText("Камера: выбор сделан");});layout.addView(skip);
        Button proceed=button("Завершить инициализацию", "Complete initialization", () -> {
            if(!initAcceptance.isChecked()||!cameraReviewed){Toast.makeText(this,"Подтвердите ознакомление и выберите доступ к камере.",Toast.LENGTH_LONG).show();return;}
            getPreferences(MODE_PRIVATE).edit().putString("initialization_version",INIT_VERSION).putLong("initialization_accepted_at",System.currentTimeMillis()).apply();
            showWorkspace();
        });layout.addView(proceed);scroll.addView(layout);setContentView(scroll);
    }

    private void chooseRift(){
        boolean enabled=getPreferences(MODE_PRIVATE).getBoolean("rift_wifi",false);
        new android.app.AlertDialog.Builder(this).setTitle("Пространственный разлом")
            .setMessage("При открытом приложении определяем текущую открытую Wi-Fi точку. Хеш идентификатора точки передаётся официальному серверу для поиска комнаты, может быть сопоставлен с локацией. Нет доступа к GPS, сканирования соседних сетей или фонового сбора. Отдельно включите участие в разделе Audit. Android требует разрешение местоположения для BSSID.")
            .setPositiveButton(enabled?"Отключить":"Разрешить",(d,i)->{
                getPreferences(MODE_PRIVATE).edit().putBoolean("rift_wifi",!enabled).apply();
                if(enabled){rift.stop();return;}
                if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},RIFT_PERMISSION);
                else rift.start();
                if(web!=null)web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/nearby");
            }).setNegativeButton("Отмена",null).show();
    }
    @Override protected void onResume(){super.onResume();if(rift!=null&&getPreferences(MODE_PRIVATE).getBoolean("rift_wifi",false))rift.start();}
    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(requestCode,permissions,results);
        if(requestCode==RIFT_PERMISSION){if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED&&getPreferences(MODE_PRIVATE).getBoolean("rift_wifi",false))rift.start();return;}
        if(requestCode==MEDIA_REQUEST){mediaRuntimePending=false;finishMediaPermission();return;}
        if(requestCode==CAMERA_REQUEST && initCamera!=null){cameraReviewed=true;initCamera.setText(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED?"Камера: разрешена":"Камера: не разрешена");}
    }

    private void showWorkspace() {
        initCamera=null;initAcceptance=null;
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackground(MysticUi.backdrop());
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });

        GridLayout bar = new GridLayout(this);
        android.content.res.Configuration layout = getResources().getConfiguration();
        int columns = layout.screenWidthDp>=340&&layout.fontScale<=1.25f?4:2;
        bar.setColumnCount(columns);
        bar.setPadding(dp(8), dp(8), dp(8), dp(8));
        TextView title = new TextView(this);
        workspaceTitle=title;
        workspace=MobileWorkspace.normalize(getPreferences(MODE_PRIVATE).getString("workspace",MobileWorkspace.AUDIT));
        MysticUi.title(title,"MysticEgo · "+workspace,20);
        title.setPadding(dp(12), 0, dp(4), 0);
        title.setMinHeight(dp(52));
        root.addView(title, new LinearLayout.LayoutParams(-1, -2));
        title.setGravity(Gravity.CENTER_VERTICAL);
        Button[] actions = {
            button("Главная", "Главная текущего пространства", () -> web.loadUrl(MobileWorkspace.home(workspace))),
            button("Телефон", "Телефон и контакты", () -> startActivity(new Intent(this, PhoneActivity.class))),
            button("Режим", "Выбрать Audit или Orchestra", this::chooseWorkspace),
            button("Ещё", "Дополнительные инструменты MysticEgo", this::showTools)
        };
        for (int index = 0; index < actions.length; index++) {
            Button action = actions[index];
            action.setMinimumHeight(dp(48));
            GridLayout.LayoutParams cell = new GridLayout.LayoutParams(
                GridLayout.spec(index / columns), GridLayout.spec(index % columns, 1f));
            cell.width = 0;
            cell.height = -2;
            cell.setMargins(dp(2), 0, dp(2), 0);
            bar.addView(action, cell);
        }
        android.widget.ProgressBar progress=new android.widget.ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);progress.setProgressTintList(android.content.res.ColorStateList.valueOf(MysticUi.ACCENT));
        progress.setVisibility(android.view.View.INVISIBLE);
        root.addView(progress,new LinearLayout.LayoutParams(-1,dp(3)));
        web = new WebView(this);
        web.setBackgroundColor(MysticUi.BACK);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSafeBrowsingEnabled(true);
        // Disabled in normal builds; server origin and domain association remain independent gates.
        PasskeyWebView.configure(this,settings);
        settings.setUserAgentString(settings.getUserAgentString() + " MysticEgoAndroid/1 MysticModel/" + safeModel());
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String url = request.getUrl().toString();
                String localAction=MobileLocalActions.resolve(url);
                if(localAction!=null){if(request.hasGesture()&&view==web&&hasWindowFocus()&&MobileRoutes.trustedPage(view.getUrl())) confirmLocalAction(localAction);return true;}
                if (request.hasGesture() && "mysticego://spatial".equals(url)) { openSpatialBrowser(); return true; }
                if (MobileRoutes.trustedPage(url)) return false;
                if (request.hasGesture() && RELEASES.equals(url)) openReleasePage();
                else Toast.makeText(MainActivity.this, "External navigation blocked", Toast.LENGTH_SHORT).show();
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                // Defense in depth for navigation paths not seen by shouldOverrideUrlLoading.
                if (!MobileRoutes.trustedPage(url)) {
                    view.stopLoading();
                    view.loadUrl(MobileRoutes.HOME);
                    return;
                }
                super.onPageStarted(view, url, favicon);
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                Toast.makeText(MainActivity.this, "Secure connection failed", Toast.LENGTH_LONG).show();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view,int value){progress.setProgress(value);progress.setVisibility(value<100?android.view.View.VISIBLE:android.view.View.INVISIBLE);}
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(()->askMediaPermission(request));
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if(mediaRequest==request){mediaRequest=null;mediaResources=null;mediaPage=null;}
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, false, false);
            }
        });
        // No JavaScript bridge, no file picker, no downloads or privileged device actions.
        web.setDownloadListener((url, agent, disposition, mime, length) ->
            Toast.makeText(this, "Downloads are not supported in this preview", Toast.LENGTH_SHORT).show());
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        setContentView(root);
        root.requestApplyInsets();
        openIntent(getIntent());
    }

    private void confirmLocalAction(String action) {
        long now=android.os.SystemClock.elapsedRealtime();
        if(localActionDialog!=null||now-lastLocalAction<1000||web==null||!hasWindowFocus()||!MobileRoutes.trustedPage(web.getUrl()))return;
        lastLocalAction=now;
        String page=web.getUrl();
        String message;
        switch(action){
            case "signal-device": message="Подать короткий локальный сигнал?";break;
            case "open-app-settings": message="Открыть системные настройки именно MysticEgo Mobile?";break;
            case "show-device-info": message="Показать технические сведения об этом устройстве? Данные останутся на экране.";break;
            default:return;
        }
        localActionDialog=new android.app.AlertDialog.Builder(this).setTitle("MysticEgo · Действие на устройстве")
            .setMessage(message).setNegativeButton("Отмена",null).setPositiveButton("Выполнить",(dialog,which)->{
                if(web==null||isFinishing()||!page.equals(web.getUrl())||!MobileRoutes.trustedPage(web.getUrl()))return;
                if("signal-device".equals(action)){
                    web.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                    Toast.makeText(this,"Локальный сигнал MysticEgo",Toast.LENGTH_SHORT).show();
                }else if("open-app-settings".equals(action)){
                    try{startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts("package",getPackageName(),null)));}
                    catch(android.content.ActivityNotFoundException ex){Toast.makeText(this,"Настройки недоступны",Toast.LENGTH_SHORT).show();}
                }else if("show-device-info".equals(action)){
                    new android.app.AlertDialog.Builder(this).setTitle("Устройство").setMessage(deviceReport()).setPositiveButton("Закрыть",null).show();
                }
            }).create();
        localActionDialog.setOnDismissListener(dialog->localActionDialog=null);
        localActionDialog.show();
    }

    private void askMediaPermission(PermissionRequest request) {
        String[] resources=request.getResources();
        if(web==null||!hasWindowFocus()||!MobileRoutes.trustedPage(web.getUrl())||
            !MobileRoutes.trustedPage(request.getOrigin().toString())||resources.length<1||resources.length>2||mediaRequest!=null||mediaRuntimePending){
            request.deny();return;
        }
        java.util.LinkedHashSet<String> permissions=new java.util.LinkedHashSet<>();
        for(String resource:resources){
            String permission=PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)?Manifest.permission.CAMERA:
                PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)?Manifest.permission.RECORD_AUDIO:null;
            if(permission==null||!permissions.add(permission)){request.deny();return;}
        }
        mediaRequest=request;mediaResources=resources.clone();mediaPage=web.getUrl();
        new android.app.AlertDialog.Builder(this).setTitle("MysticEgo · Разрешение")
            .setMessage(permissions.size()==2?"Разрешить камеру и микрофон для текущего видеозвонка?":permissions.contains(Manifest.permission.CAMERA)?"Разрешить камеру для текущего запроса?":"Разрешить микрофон для текущего запроса?")
            .setPositiveButton("Разрешить",(d,w)->{
                if(mediaRequest!=request)return;
                if(web==null||!java.util.Objects.equals(mediaPage,web.getUrl())){denyMediaPermission();return;}
                String[] missing=permissions.stream().filter(p->checkSelfPermission(p)!=PackageManager.PERMISSION_GRANTED).toArray(String[]::new);
                if(missing.length==0)finishMediaPermission();else{mediaRuntimePending=true;requestPermissions(missing,MEDIA_REQUEST);}
            }).setNegativeButton("Отмена",(d,w)->{if(mediaRequest==request)denyMediaPermission();})
            .setOnCancelListener(d->{if(mediaRequest==request)denyMediaPermission();}).show();
    }
    private void finishMediaPermission(){
        PermissionRequest request=mediaRequest;String[] resources=mediaResources;String page=mediaPage;
        mediaRequest=null;mediaResources=null;mediaPage=null;if(request==null||resources==null)return;
        if(web==null||isFinishing()||isDestroyed()||!java.util.Objects.equals(page,web.getUrl())||!MobileRoutes.trustedPage(web.getUrl())||!MobileRoutes.trustedPage(request.getOrigin().toString())){request.deny();return;}
        for(String resource:resources){
            String permission=PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)?Manifest.permission.CAMERA:Manifest.permission.RECORD_AUDIO;
            if(checkSelfPermission(permission)!=PackageManager.PERMISSION_GRANTED){request.deny();return;}
        }
        request.grant(resources);
    }
    private void denyMediaPermission(){if(mediaRequest!=null){PermissionRequest request=mediaRequest;mediaRequest=null;mediaResources=null;mediaPage=null;request.deny();}}

    private String safeModel() {
        String model=(Build.MANUFACTURER+" "+Build.MODEL).replaceAll("[^A-Za-z0-9._ -]", "_").trim().replace(' ', '_');
        return model.substring(0,Math.min(80,model.length()));
    }

    private void chooseInference() {
        android.app.ActivityManager.MemoryInfo memory=new android.app.ActivityManager.MemoryInfo();
        ((android.app.ActivityManager)getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(memory);
        android.os.BatteryManager battery=(android.os.BatteryManager)getSystemService(BATTERY_SERVICE);
        int level=battery==null?-1:battery.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        int thermal=android.os.Build.VERSION.SDK_INT>=29?((android.os.PowerManager)getSystemService(POWER_SERVICE)).getCurrentThermalStatus():-1;
        String warning=LocalInferencePolicy.block(1,memory.availMem,memory.lowMemory,level,thermal);
        String[] choices={"Встроенная модель"+(warning==null?"":" · рекомендуется сервер"),"Локальный API (PocketPal / llama.cpp)","Сервер MysticEgo","Облачная модель и речь"};
        new android.app.AlertDialog.Builder(this).setTitle("MysticEgo · Вычисления ИИ").setItems(choices,(dialog,index)->{
            switch(index){
                case 0:startActivity(new Intent(this,EmbeddedModelActivity.class));break;
                case 1:startActivity(new Intent(this,LocalModelActivity.class));break;
                case 2:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant");break;
                case 3:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant?tab=compute");break;
            }
        }).setNegativeButton("Отмена",null).show();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private Button button(String text, String description, Runnable action) {
        Button result = new Button(this);
        result.setText(text); result.setContentDescription(description);
        MysticUi.button(result,false);
        result.setOnClickListener(view -> action.run());
        return result;
    }

    private void scanQr() {
        new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt("Отсканируйте QR входа или друга MysticEgo").setBeepEnabled(false)
            .setBarcodeImageEnabled(false).setOrientationLocked(false).initiateScan();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        IntentResult result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (result == null) { super.onActivityResult(requestCode, resultCode, data); return; }
        String value = result.getContents();
        if (value == null) return;
        String target=MobileQr.resolve(value);
        if (target != null && web != null) web.loadUrl(target);
        else Toast.makeText(this, "Некорректный QR MysticEgo", Toast.LENGTH_SHORT).show();
    }

    private void openSpatialBrowser() {
        new android.app.AlertDialog.Builder(this).setTitle("MysticEgo · Пространственный AR")
            .setMessage("Открыть защищённую страницу в Chrome? Вход в браузере отдельный; токены приложения не передаются.")
            .setPositiveButton("Открыть",(dialog,which)->{
                Intent external=new Intent(Intent.ACTION_VIEW,Uri.parse(MobileRoutes.ORIGIN+"/audit-portal/assistant?tab=spatial"));
                external.setPackage("com.android.chrome");
                try{startActivity(external);}
                catch(android.content.ActivityNotFoundException ex){Toast.makeText(this,"Для пространственного AR установите Google Chrome.",Toast.LENGTH_LONG).show();}
            }).setNegativeButton("Отмена",null).show();
    }

    private void openReleasePage() {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES))); }
        catch (android.content.ActivityNotFoundException ex) {
            Toast.makeText(this, "No browser installed", Toast.LENGTH_SHORT).show();
        }
    }

    private void showTools(){
        String[] tools={"Назад","Обновить страницу","Сканировать QR","Вычисления ИИ","Mobile Agent — сопряжение телефона","DarkIdentity","Сведения о связи и SIM","Пространственный разлом","Creator Hub","Финансы Orchestra","Безопасность аккаунта"};
        new android.app.AlertDialog.Builder(this).setTitle("Инструменты MysticEgo").setItems(tools,(d,i)->{
            switch(i){
                case 0:if(web.canGoBack())web.goBack();break;
                case 1:web.reload();break;
                case 2:scanQr();break;
                case 3:chooseInference();break;
                case 4:startActivity(new Intent(this,MobileAgentActivity.class));break;
                case 5:startActivity(new Intent(this,DarkIdentityActivity.class));break;
                case 6:showNetwork();break;
                case 7:chooseRift();break;
                case 8:web.loadUrl(MobileRoutes.resolve("mysticego://open/audit-creator"));break;
                case 9:web.loadUrl(MobileRoutes.resolve("mysticego://open/orchestra-funding"));break;
                case 10:web.loadUrl(MobileRoutes.resolve("mysticego://open/"+(MobileWorkspace.ORCHESTRA.equals(workspace)?"orchestra-security":"audit-security")));break;
            }
        }).setNegativeButton("Закрыть",null).show();
    }

    private void chooseWorkspace(){
        LinearLayout choices=new LinearLayout(this);choices.setOrientation(LinearLayout.VERTICAL);choices.setPadding(dp(18),dp(10),dp(18),dp(8));
        android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(this).setTitle("Пространство MysticEgo").setNegativeButton("Отмена",null).create();
        String[][] modes={{"Audit","Играть, общаться, создавать и смотреть трансляции",MobileWorkspace.AUDIT},{"Orchestra","Управлять студией и её инфраструктурой",MobileWorkspace.ORCHESTRA},{"Agent / Local","Локальные ПК · "+(wifiConnected()?"Wi-Fi подключён":"Wi-Fi не подключён"),"agent"}};
        for(String[] mode:modes){
            LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(14),dp(12),dp(14),dp(12));card.setBackground(MysticUi.card(this,MysticUi.SURFACE,18));
            TextView label=new TextView(this);MysticUi.title(label,mode[0]+(workspace.equals(mode[2])?" · текущее":""),18);card.addView(label);
            TextView desc=new TextView(this);MysticUi.body(desc,mode[1]);card.addView(desc);
            Button select=new Button(this);select.setText(mode[2].equals("agent")?"Проверить доступность":"Открыть "+mode[0]);MysticUi.button(select,workspace.equals(mode[2]));
            LinearLayout.LayoutParams btn=new LinearLayout.LayoutParams(-1,-2);btn.topMargin=dp(8);card.addView(select,btn);
            select.setOnClickListener(v->{
                dialog.dismiss();
                if(mode[2].equals("agent")){
                    new android.app.AlertDialog.Builder(this).setTitle("Agent · Local")
                    .setMessage((wifiConnected()?"Wi-Fi подключён.":"Wi-Fi не подключён.")+" Для управления PC Agent необходима проверенная связь с Local и отдельные права на станции. Этот локальный канал ещё не реализован; команды не отправляются.")
                    .setPositiveButton("Закрыть",null).show();return;
                }
                workspace=MobileWorkspace.normalize(mode[2]);
                getPreferences(MODE_PRIVATE).edit().putString("workspace",workspace).apply();
                workspaceTitle.setText("MysticEgo · "+workspace);MysticUi.appear(workspaceTitle);
                web.loadUrl(MobileWorkspace.home(workspace));
            });
            LinearLayout.LayoutParams item=new LinearLayout.LayoutParams(-1,-2);item.bottomMargin=dp(8);choices.addView(card,item);
        }
        ScrollView scroll=new ScrollView(this);scroll.addView(choices);dialog.setView(scroll);dialog.show();
    }
    private boolean wifiConnected(){
        android.net.ConnectivityManager manager=getSystemService(android.net.ConnectivityManager.class);
        if(manager==null)return false;
        android.net.Network network=manager.getActiveNetwork();
        android.net.NetworkCapabilities caps=network==null?null:manager.getNetworkCapabilities(network);
        return caps!=null&&caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)&&!caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN);
    }
    private String operatorText(String value){
        if(value==null||value.trim().isEmpty())return "Неизвестно";
        String clean=value.replaceAll("\\p{Cntrl}","");return clean.substring(0,Math.min(100,clean.length()));
    }
    private void showNetwork(){
        android.telephony.TelephonyManager tm=getSystemService(android.telephony.TelephonyManager.class);
        String report="Активная сеть: "+(wifiConnected()?"Wi-Fi":"Другая или недоступна");
        if(tm!=null)try{
            report+="\nОператор SIM: "+operatorText(tm.getSimOperatorName())+
                "\nТекущий оператор: "+operatorText(tm.getNetworkOperatorName())+
                "\nСтрана SIM: "+operatorText(tm.getSimCountryIso())+
                "\nСтрана сети: "+operatorText(tm.getNetworkCountryIso());
        }catch(SecurityException|UnsupportedOperationException ignored){report+="\nСведения об операторе недоступны.";}
        new android.app.AlertDialog.Builder(this).setTitle("Сведения о связи").setMessage(report+"\n\nДанные только на экране. Они не подтверждают владение номером. Привязка номера требует отдельной проверки.")
            .setPositiveButton("Закрыть",null).show();
    }

    private void openIntent(Intent intent) {
        String data = intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getDataString() : null;
        if(data==null){web.loadUrl(MobileWorkspace.home(workspace));return;}
        String target=MobileRoutes.resolve(data);
        workspace=MobileWorkspace.fromPage(target);
        workspaceTitle.setText("MysticEgo · "+workspace);
        web.loadUrl(target);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if(initialized()&&web!=null)openIntent(intent);
    }


    @Override protected void onPause(){if(rift!=null)rift.stop();super.onPause();}
    @Override protected void onStop() {
        if(localActionDialog!=null)localActionDialog.dismiss();
        denyMediaPermission();
        if(web!=null)CookieManager.getInstance().flush();
        super.onStop();
    }

    @Override protected void onDestroy() {
        if(rift!=null)rift.stop();
        denyMediaPermission();
        if (web != null) {
            web.stopLoading();
            if (web.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
