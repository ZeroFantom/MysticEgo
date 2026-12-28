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
import android.widget.ScrollView;
import android.content.pm.PackageManager;
import android.Manifest;
import android.app.ActivityManager;
import android.os.StatFs;
import android.util.DisplayMetrics;
import java.util.Locale;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

/** Minimal Android client. Auth remains inside the trusted first-party web application. */
public final class MainActivity extends ComponentActivity {
    private WebView web;
    private ChibiOverlay chibi;
    private AuditMessageNotices auditNotices;
    private AuditCardBridge auditCards;
    private RiftWifi rift;
    private static final int RIFT_PERMISSION=312;
    private Button[] navigation;
    private String workspace=MobileWorkspace.AUDIT;
    private static final String INIT_VERSION = "mobile-init-2";
    private static final int START_PERMISSIONS = 310;
    private LinearLayout offlinePanel;
    private static final int PICK_DOCUMENT=314;
    private android.webkit.ValueCallback<Uri[]> documentResult;
    private String documentPage;
    private boolean pickerActive;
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
        scroll.setBackground(MysticUi.backdrop());
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        layout.setPadding(dp(28), dp(32), dp(28), dp(32));
        TextView title = new TextView(this);
        MysticUi.title(title,"Добро пожаловать в MysticEgo",32);
        layout.addView(title);
        TextView description = new TextView(this);
        MysticUi.body(description,"Камера нужна для QR, микрофон — для голосовых сообщений, телефон — для звонков. Можно включить уведомления и выбирать фото и файлы для загрузки. Контакты и их vCard сохраняются на этом устройстве. При входе сервер получает модель телефона и версию Android.");
        description.setPadding(0,dp(16),0,dp(32));
        layout.addView(description);
        Button allow = button("Разрешить доступ","Разрешить доступ",this::requestStartPermissions);
        MysticUi.button(allow,true);
        layout.addView(allow);
        Button skip = button("Продолжить без доступа","Продолжить без доступа",this::finishInitialization);
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(-1,-2);
        gap.topMargin=dp(12);
        layout.addView(skip,gap);
        scroll.addView(layout);
        MysticUi.safeInsets(scroll,0);
        setContentView(scroll);
    }

    private void requestStartPermissions(){
        java.util.ArrayList<String> permissions=new java.util.ArrayList<>(java.util.Arrays.asList(
            Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO, Manifest.permission.READ_CONTACTS,
            Manifest.permission.CALL_PHONE));
        if(Build.VERSION.SDK_INT>=33)permissions.add(Manifest.permission.POST_NOTIFICATIONS);
        permissions.removeIf(permission->checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED);
        if(permissions.isEmpty())finishInitialization();
        else requestPermissions(permissions.toArray(new String[0]),START_PERMISSIONS);
    }

    private void finishInitialization(){
        getPreferences(MODE_PRIVATE).edit().putString("initialization_version",INIT_VERSION)
            .putLong("initialization_accepted_at",System.currentTimeMillis()).apply();
        showWorkspace();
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
        if(requestCode==START_PERMISSIONS && !initialized())finishInitialization();
    }

    private void showWorkspace() {
        getSystemService(android.app.NotificationManager.class).createNotificationChannel(
            new android.app.NotificationChannel(AuditMessageNotices.CHANNEL,"Сообщения MysticEgo",android.app.NotificationManager.IMPORTANCE_DEFAULT));
        PhoneBook.refresh(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackground(MysticUi.backdrop());
        // A single inset owner keeps the WebView and controls above a docked keyboard.
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        MysticUi.safeInsets(root,0);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBaselineAligned(false);
        bar.setPadding(dp(4), dp(3), dp(4), dp(3));
        bar.setBackground(MysticUi.card(this,MysticUi.SURFACE,32));
        workspace=MobileWorkspace.normalize(getPreferences(MODE_PRIVATE).getString("workspace",MobileWorkspace.AUDIT));
        navigation = new Button[]{
            button("Чаты", "Чаты, личные сообщения", () -> openTab(MobileNavigation.CHATS)),
            button("Ассистент", "Ассистент", () -> openTab(MobileNavigation.ASSISTANT)),
            button("Телефон", "Телефон и контакты", () -> startActivity(new Intent(this, PhoneActivity.class))),
            button("Избранное", "Избранное на этом телефоне", this::openSaved),
            button("Ещё", MobileNavigation.moreDescription(workspace), this::showTools)
        };
        int[] icons={R.drawable.nav_chat,R.drawable.nav_assistant,R.drawable.nav_phone,R.drawable.nav_saved,R.drawable.nav_menu};
        String[] compact={"Чат","ИИ","Тел.","Избр.","Ещё"};
        for (int i=0;i<navigation.length;i++) {
            Button action=navigation[i];
            String full=action.getText().toString(),shortName=compact[i];
            action.setTooltipText(full);
            action.setSingleLine(true);
            action.setGravity(Gravity.CENTER);
            action.setTextSize(11);
            action.setMinimumHeight(dp(54));
            action.setPadding(dp(2),dp(5),dp(2),dp(5));
            action.setCompoundDrawablesWithIntrinsicBounds(0,icons[i],0,0);
            action.setCompoundDrawablePadding(dp(3));
            action.setBackground(MysticUi.ripple(this,Color.TRANSPARENT,24));
            action.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
                int width=r-l-action.getPaddingLeft()-action.getPaddingRight();
                String label=action.getPaint().measureText(full)<=width ? full
                    : action.getPaint().measureText(shortName)<=width ? shortName : "";
                if(!label.contentEquals(action.getText()))action.setText(label);
            });
            bar.addView(action,new LinearLayout.LayoutParams(0,-2,1));
        }
        bar.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            int slots=MobileNavigation.slots(r-l-bar.getPaddingLeft()-bar.getPaddingRight(),dp(48));
            for(int i=0;i<MobileNavigation.MORE;i++)
                navigation[i].setVisibility(i<slots-1?android.view.View.VISIBLE:android.view.View.GONE);
        });
        android.widget.ProgressBar progress=new android.widget.ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);progress.setProgressTintList(android.content.res.ColorStateList.valueOf(MysticUi.ACCENT));
        progress.setVisibility(android.view.View.INVISIBLE);
        root.addView(progress,new LinearLayout.LayoutParams(-1,dp(3)));
        web = new WebView(this);
        chibi = new ChibiOverlay(this, web, () -> MobileWorkspace.AUDIT.equals(workspace));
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
        settings.setUserAgentString(settings.getUserAgentString() + " MysticEgoAndroid/1 MysticChibi/1 MysticModel/" + safeModel());
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        auditCards = new AuditCardBridge(web, () -> workspace);
        auditNotices = new AuditMessageNotices(this, web, () -> workspace);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String url = request.getUrl().toString();
                String skin=ChibiPolicy.skin(url);
                if (skin!=null) {
                    if (view==web && request.hasGesture() && hasWindowFocus()) chibi.request(skin);
                    return true;
                }
                String localAction=MobileLocalActions.resolve(url);
                if(localAction!=null){if(request.hasGesture()&&view==web&&hasWindowFocus()&&MobileRoutes.trustedPage(view.getUrl())) confirmLocalAction(localAction);return true;}
                if (request.hasGesture() && "mysticego://spatial".equals(url)) { openSpatialBrowser(); return true; }
                if (MobileRoutes.trustedPage(url)) return false;
                if (request.hasGesture() && RELEASES.equals(url)) openReleasePage();
                else Toast.makeText(MainActivity.this, "External navigation blocked", Toast.LENGTH_SHORT).show();
                return true;
            }
            @Override public void doUpdateVisitedHistory(WebView view,String url,boolean reload) {
                super.doUpdateVisitedHistory(view,url,reload);
                followWorkspace(url);
                int active=MobileNavigation.selected(url);
                for(int i=0;i<navigation.length;i++){
                    Button item=navigation[i];
                    if(item.isSelected()==(active==i))continue;
                    item.setSelected(active==i);
                    item.setTextColor(active==i?MysticUi.INK:MysticUi.MUTED);
                    item.setBackground(MysticUi.ripple(MainActivity.this,active==i?0xFF51416F:Color.TRANSPARENT,24));
                }
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                chibi.close();
                auditNotices.reset();
                auditCards.reset();
                cancelDocument();
                // Defense in depth for navigation paths not seen by shouldOverrideUrlLoading.
                if (!MobileRoutes.trustedPage(url)) {
                    view.stopLoading();
                    view.loadUrl(MobileRoutes.HOME);
                    return;
                }
                offlinePanel.setVisibility(android.view.View.GONE);
                web.setVisibility(android.view.View.VISIBLE);
                super.onPageStarted(view, url, favicon);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error){
                if(request.isForMainFrame())showOffline();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse response){
                if(request.isForMainFrame() && response.getStatusCode()>=500)showOffline();
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if(error.getUrl().equals(view.getUrl()))showOffline();
                Toast.makeText(MainActivity.this, "Secure connection failed", Toast.LENGTH_LONG).show();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view,int value){progress.setProgress(value);progress.setVisibility(value<100?android.view.View.VISIBLE:android.view.View.INVISIBLE);}
            @Override public boolean onShowFileChooser(WebView view,android.webkit.ValueCallback<Uri[]> callback,
                    WebChromeClient.FileChooserParams params){
                if(pickerActive || view!=web || !hasWindowFocus() || !MobileRoutes.trustedPage(view.getUrl())
                    || params.getMode()!=WebChromeClient.FileChooserParams.MODE_OPEN){
                    callback.onReceiveValue(null);
                    return true;
                }
                Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                java.util.ArrayList<String> types=new java.util.ArrayList<>();
                for(String group:params.getAcceptTypes()){
                    for(String type:group.split(",")){
                        type=type.trim();
                        if(type.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.*+-]+"))types.add(type);
                    }
                }
                pick.setType(types.size()==1?types.get(0):"*/*");
                if(types.size()>1)pick.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
                documentResult=callback;
                documentPage=view.getUrl();
                pickerActive=true;
                try{startActivityForResult(pick,PICK_DOCUMENT);}
                catch(android.content.ActivityNotFoundException ex){pickerActive=false;cancelDocument();}
                return true;
            }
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
        // Downloads stay disabled. Uploads use a single document grant.
        web.setDownloadListener((url, agent, disposition, mime, length) ->
            Toast.makeText(this, "Downloads are not supported in this preview", Toast.LENGTH_SHORT).show());
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        offlinePanel = new LinearLayout(this);
        offlinePanel.setGravity(Gravity.CENTER_VERTICAL);
        offlinePanel.setOrientation(LinearLayout.VERTICAL);
        offlinePanel.setPadding(dp(24),dp(16),dp(24),dp(16));
        TextView unavailable=new TextView(this);
        MysticUi.title(unavailable,"Нет связи с сервером",26);
        offlinePanel.addView(unavailable);
        TextView detail=new TextView(this);
        MysticUi.body(detail,"Пока можно записать сообщение в Избранное или открыть контакты телефона.");
        detail.setPadding(0,dp(8),0,dp(20));
        offlinePanel.addView(detail);
        offlinePanel.addView(button("Избранное","Открыть локальные сообщения",this::openSaved));
        Button retry=button("Повторить подключение","Повторить подключение",()->web.reload());
        LinearLayout.LayoutParams retryParams=new LinearLayout.LayoutParams(-1,-2);
        retryParams.topMargin=dp(12);
        offlinePanel.addView(retry,retryParams);
        offlinePanel.setVisibility(android.view.View.GONE);
        root.addView(offlinePanel,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout.LayoutParams navParams=new LinearLayout.LayoutParams(-1,-2);
        navParams.setMargins(dp(6),dp(4),dp(6),dp(6));
        root.addView(bar,navParams);
        setContentView(root);
        root.requestApplyInsets();
        openIntent(getIntent());
        android.net.ConnectivityManager manager=getSystemService(android.net.ConnectivityManager.class);
        if(manager!=null && manager.getActiveNetwork()==null)showOffline();
    }

    private void setWorkspace(String mode){
        workspace=MobileWorkspace.normalize(mode);
        navigation[MobileNavigation.MORE].setContentDescription(MobileNavigation.moreDescription(workspace));
    }
    // History (including SPA navigation and Back) changes the live workspace, never the saved preference.
    private void followWorkspace(String url){
        String next=MobileNavigation.workspaceForPage(url,workspace);
        if(next.equals(workspace))return;
        setWorkspace(next);
        chibi.close();
        auditNotices.reset();
        auditCards.reset();
    }
    private void openTab(int tab){
        String visibleUrl=web.getVisibility()==android.view.View.VISIBLE?web.getUrl():null;
        String target=MobileNavigation.tabTarget(tab,visibleUrl,workspace);
        if(target!=null)web.loadUrl(target);
    }
    private void openSaved(){startActivity(new Intent(this,SavedActivity.class));}
    private void showOffline(){
        chibi.close();
        web.setVisibility(android.view.View.GONE);
        offlinePanel.setVisibility(android.view.View.VISIBLE);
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
        MysticActions.show(this,"Вычисления ИИ",choices,new String[]{"✦","⌁","☁","◎"},index->{
            switch(index){
                case 0:startActivity(new Intent(this,EmbeddedModelActivity.class));break;
                case 1:startActivity(new Intent(this,LocalModelActivity.class));break;
                case 2:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant");break;
                case 3:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant?tab=compute");break;
            }
        });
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

    private void cancelDocument(){
        android.webkit.ValueCallback<Uri[]> callback=documentResult;
        documentResult=null;
        documentPage=null;
        if(callback!=null)callback.onReceiveValue(null);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if(requestCode==315){
            super.onActivityResult(requestCode,resultCode,data);
            String term=resultCode==RESULT_OK && data!=null?data.getStringExtra("term"):null;
            if(web!=null && term!=null && !term.isEmpty() && term.length()<=2048){
                String route=MobileWorkspace.ORCHESTRA.equals(workspace)?"assistant":"audit-assistant";
                web.loadUrl(MobileRoutes.resolve("mysticego://open/"+route)+"#search-draft="+Uri.encode(term));
            }
            return;
        }
        if(requestCode==PICK_DOCUMENT){
            super.onActivityResult(requestCode,resultCode,data);
            pickerActive=false;
            Uri uri=resultCode==RESULT_OK && data!=null?data.getData():null;
            android.webkit.ValueCallback<Uri[]> callback=documentResult;
            boolean usable=callback!=null && web!=null && documentPage!=null && documentPage.equals(web.getUrl())
                && uri!=null && "content".equals(uri.getScheme()) && android.provider.DocumentsContract.isDocumentUri(this,uri)
                && checkUriPermission(uri,android.os.Process.myPid(),android.os.Process.myUid(),Intent.FLAG_GRANT_READ_URI_PERMISSION)==PackageManager.PERMISSION_GRANTED;
            documentPage=null;
            documentResult=null;
            if(callback!=null)callback.onReceiveValue(usable?new Uri[]{uri}:null);
            return;
        }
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
        followWorkspace(web.getUrl());
        class Sheet {
            final java.util.ArrayList<String> labels=new java.util.ArrayList<>(),marks=new java.util.ArrayList<>();
            final java.util.ArrayList<Runnable> handlers=new java.util.ArrayList<>();
            void add(String title,String mark,Runnable open){
                labels.add(title);marks.add(mark);handlers.add(open);
            }
        }
        Sheet sheet=new Sheet();
        sheet.add(MobileNavigation.workspaceAction(workspace),"⇄",this::chooseWorkspace);
        String[] fallbackMarks={"◌","✦","☎","★"};
        for(int i=0;i<MobileNavigation.MORE;i++)if(navigation[i].getVisibility()==android.view.View.GONE){
            sheet.add(navigation[i].getTooltipText().toString(),fallbackMarks[i],navigation[i]::performClick);
        }
        if(BuildConfig.HAS_MINI)sheet.add("Мини-аватар","✦",()->{
            chibi.close();
            startActivity(new Intent(this,MiniVrmActivity.class));
        });
        sheet.add("Главная","⌂",()->web.loadUrl(MobileWorkspace.home(workspace)));
        sheet.add("Профиль","◉",()->web.loadUrl(MobileNavigation.profile(workspace)));
        sheet.add("Организации","◇",()->web.loadUrl(MobileNavigation.organizations(workspace)));
        sheet.add("Назад","←",()->{if(web.canGoBack())web.goBack();});
        sheet.add("Обновить страницу","↻",web::reload);
        sheet.add("Сканировать QR","▦",this::scanQr);
        sheet.add("Вычисления ИИ","✦",this::chooseInference);
        sheet.add("Mobile Agent — сопряжение телефона","⌁",()->{chibi.close();startActivity(new Intent(this,MobileAgentActivity.class));});
        sheet.add("DarkIdentity","◉",()->startActivity(new Intent(this,DarkIdentityActivity.class)));
        sheet.add("Сведения о связи и SIM","▥",this::showNetwork);
        sheet.add("Пространственный разлом","◇",this::chooseRift);
        sheet.add("Creator Hub","✎",()->web.loadUrl(MobileRoutes.resolve("mysticego://open/audit-creator")));
        sheet.add("Финансы Orchestra","◈",()->web.loadUrl(MobileRoutes.resolve("mysticego://open/orchestra-funding")));
        boolean orchestra=MobileWorkspace.ORCHESTRA.equals(workspace);
        Runnable security=()->web.loadUrl(MobileRoutes.resolve("mysticego://open/"+(orchestra?"orchestra-security":"audit-security")));
        sheet.add("Безопасность аккаунта","♢",security);
        sheet.add("Уведомления","◌",()->web.loadUrl(MobileRoutes.resolve("mysticego://open/"+(orchestra?"notifications":"audit-notifications"))));
        sheet.add("Привязать номер по SMS","✉",security);
        sheet.add("SMS","✉",()->startActivity(new Intent(this,SmsActivity.class)));
        sheet.add("Браузер","◎",()->startActivityForResult(new Intent(this,BrowserActivity.class),315));
        MysticActions.show(this,"Меню",sheet.labels.toArray(new String[0]),sheet.marks.toArray(new String[0]),i->sheet.handlers.get(i).run());
    }

    private void chooseWorkspace(){
        String[] modes={MobileWorkspace.AUDIT,MobileWorkspace.ORCHESTRA,"agent"};
        String[] labels={"Audit","Orchestra","Agent / Local"};
        String[] details={"Общение, творчество и трансляции","Студия и инфраструктура",
            "Рабочий аккаунт и регистрация телефона на площадке"};
        for(int i=0;i<modes.length;i++){
            if(workspace.equals(modes[i]))labels[i]+=" · текущее";
        }
        MysticActions.show(this,"Пространство MysticEgo",labels,new String[]{"✦","◈","⌁"},details,index->{
            chibi.close();
            if(index==2){
                startActivity(new Intent(this, MobileWorkplaceActivity.class));
                return;
            }
            setWorkspace(modes[index]);
            getPreferences(MODE_PRIVATE).edit().putString("workspace",workspace).apply();
            web.loadUrl(MobileWorkspace.home(workspace));
        });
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
        if(data==null){web.loadUrl(MobileNavigation.chats(workspace));return;}
        String target=MobileRoutes.resolve(data);
        setWorkspace(MobileWorkspace.fromPage(target));
        web.loadUrl(target);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(chibi!=null)chibi.close();
        setIntent(intent);
        if(initialized()&&web!=null)openIntent(intent);
    }


    @Override protected void onStart() {
        super.onStart();
        if(auditNotices!=null)auditNotices.setStopped(false);
        if(chibi!=null)chibi.returnToApp();
    }
    @Override protected void onPause(){if(rift!=null)rift.stop();super.onPause();}
    @Override protected void onStop() {
        if(chibi!=null)chibi.leaveApp();
        if(auditNotices!=null)auditNotices.setStopped(true);
        if(localActionDialog!=null)localActionDialog.dismiss();
        denyMediaPermission();
        if(web!=null)CookieManager.getInstance().flush();
        super.onStop();
    }

    @Override protected void onDestroy() {
        if(chibi!=null)chibi.close();
        if(auditNotices!=null)auditNotices.reset();
        if(auditCards!=null)auditCards.destroy();
        cancelDocument();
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
