package ru.isdarkline.mysticego;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import android.graphics.Bitmap;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.content.pm.PackageManager;
import android.Manifest;
import android.app.ActivityManager;
import android.os.StatFs;
import android.util.DisplayMetrics;
import java.util.Locale;
import android.widget.LinearLayout;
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
    private WorkspaceBar navigation;
    private String workspace=MobileWorkspace.AUDIT;
    private static final String INIT_VERSION = "mobile-init-2";
    private static final int START_PERMISSIONS = 310;
    private WorkspacePage offlinePanel;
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
        return info(R.string.workspace_model,Build.MANUFACTURER+" "+Build.MODEL)
                +"\nAndroid · "+Build.VERSION.RELEASE+" (API "+Build.VERSION.SDK_INT+")"
                +"\n"+info(R.string.workspace_security_patch,Build.VERSION.SECURITY_PATCH)
                +"\nCPU ABI · "+String.join(", ",Build.SUPPORTED_ABIS)
                +"\n"+info(R.string.workspace_display,screen.widthPixels+" × "+screen.heightPixels+" px, "+screen.densityDpi+" dpi")
                +"\n"+info(R.string.workspace_ram,memory.totalMem/1048576+" MiB")
                +"\n"+info(R.string.workspace_space_free,storage.getAvailableBytes()/1048576+" MiB")
                +"\n"+info(R.string.workspace_language,Locale.getDefault().toLanguageTag())
                +"\n"+info(R.string.workspace_version,appVersion());
    }

    private String info(int label, String value) {
        return getString(label)+" · "+value;
    }

    private String appVersion() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException ex) { return getString(R.string.workspace_unknown); }
    }

    private void showInitialization() {
        setContentView(WorkspacePage.welcome(this, this::requestStartPermissions, this::finishInitialization));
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
        new PhoneUi(this).dialog().setTitle(R.string.workspace_rift)
            .setMessage(R.string.workspace_nearby_consent)
            .setPositiveButton(enabled?R.string.workspace_disconnect:R.string.workspace_grant,(d,i)->{
                getPreferences(MODE_PRIVATE).edit().putBoolean("rift_wifi",!enabled).apply();
                if(enabled){rift.stop();return;}
                if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},RIFT_PERMISSION);
                else rift.start();
                if(web!=null)web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/nearby");
            }).setNegativeButton(R.string.phone_cancel,null).show();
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
            new android.app.NotificationChannel(AuditMessageNotices.CHANNEL,getString(R.string.workspace_channel),android.app.NotificationManager.IMPORTANCE_DEFAULT));
        PhoneBook.refresh(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        PhoneUi ui = new PhoneUi(this);
        ui.window(this);
        root.setBackgroundColor(ui.back);
        // A single inset owner keeps the WebView and controls above a docked keyboard.
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        MysticUi.safeInsets(root,0);

        workspace=MobileWorkspace.normalize(getPreferences(MODE_PRIVATE).getString("workspace",MobileWorkspace.AUDIT));
        navigation=new WorkspaceBar(this,workspace,
                () -> openTab(MobileNavigation.CHATS), () -> openTab(MobileNavigation.ASSISTANT),
                () -> startActivity(new Intent(this, PhoneActivity.class)), this::openSaved, this::showTools);
        android.widget.ProgressBar progress=new android.widget.ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);progress.setProgressTintList(android.content.res.ColorStateList.valueOf(ui.accent));
        progress.setVisibility(android.view.View.INVISIBLE);
        root.addView(progress,new LinearLayout.LayoutParams(-1,dp(3)));
        web = new WebView(this);
        chibi = new ChibiOverlay(this, web, () -> MobileWorkspace.AUDIT.equals(workspace));
        web.setBackgroundColor(ui.back);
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
                else Toast.makeText(MainActivity.this, R.string.workspace_blocked, Toast.LENGTH_SHORT).show();
                return true;
            }
            @Override public void doUpdateVisitedHistory(WebView view,String url,boolean reload) {
                super.doUpdateVisitedHistory(view,url,reload);
                followWorkspace(url);
                navigation.select(view.getVisibility()==android.view.View.VISIBLE ? MobileNavigation.selected(url) : -1);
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
                navigation.select(MobileNavigation.selected(url));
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
                Toast.makeText(MainActivity.this, R.string.workspace_secure_failed, Toast.LENGTH_LONG).show();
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
            Toast.makeText(this, R.string.workspace_download, Toast.LENGTH_SHORT).show());
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        offlinePanel = WorkspacePage.offline(this, web::reload, this::openSaved);
        offlinePanel.setVisibility(android.view.View.GONE);
        root.addView(offlinePanel,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout.LayoutParams navParams=new LinearLayout.LayoutParams(-1,-2);
        navParams.setMargins(dp(6),dp(4),dp(6),dp(6));
        root.addView(navigation,navParams);
        setContentView(root);
        root.requestApplyInsets();
        openIntent(getIntent());
        android.net.ConnectivityManager manager=getSystemService(android.net.ConnectivityManager.class);
        if(manager!=null && manager.getActiveNetwork()==null)showOffline();
    }

    private void setWorkspace(String mode){
        workspace=MobileWorkspace.normalize(mode);
        navigation.workspace(workspace);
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
        navigation.select(-1);
        if (offlinePanel.getVisibility() != android.view.View.VISIBLE) {
            offlinePanel.setVisibility(android.view.View.VISIBLE);
            MysticUi.appear(offlinePanel);
        }
    }

    private void confirmLocalAction(String action) {
        long now=android.os.SystemClock.elapsedRealtime();
        if(localActionDialog!=null||now-lastLocalAction<1000||web==null||!hasWindowFocus()||!MobileRoutes.trustedPage(web.getUrl()))return;
        lastLocalAction=now;
        String page=web.getUrl();
        int message;
        switch(action){
            case "signal-device": message=R.string.workspace_signal_confirm;break;
            case "open-app-settings": message=R.string.workspace_app_confirm;break;
            case "show-device-info": message=R.string.workspace_device_confirm;break;
            default:return;
        }
        localActionDialog=new PhoneUi(this).dialog().setTitle(R.string.workspace_local_title)
            .setMessage(message).setNegativeButton(R.string.phone_cancel,null).setPositiveButton(R.string.workspace_run,(dialog,which)->{
                if(web==null||isFinishing()||!page.equals(web.getUrl())||!MobileRoutes.trustedPage(web.getUrl()))return;
                if("signal-device".equals(action)){
                    web.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                    Toast.makeText(this,R.string.workspace_signal,Toast.LENGTH_SHORT).show();
                }else if("open-app-settings".equals(action)){
                    try{startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts("package",getPackageName(),null)));}
                    catch(android.content.ActivityNotFoundException ex){Toast.makeText(this,R.string.workspace_settings_unavailable,Toast.LENGTH_SHORT).show();}
                }else if("show-device-info".equals(action)){
                    new PhoneUi(this).dialog().setTitle(R.string.workspace_device).setMessage(deviceReport()).setPositiveButton(R.string.phone_close,null).show();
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
        new PhoneUi(this).dialog().setTitle(R.string.workspace_permission)
            .setMessage(permissions.size()==2?R.string.workspace_video_confirm:permissions.contains(Manifest.permission.CAMERA)?R.string.workspace_camera_confirm:R.string.workspace_mic_confirm)
            .setPositiveButton(R.string.workspace_grant,(d,w)->{
                if(mediaRequest!=request)return;
                if(web==null||!java.util.Objects.equals(mediaPage,web.getUrl())){denyMediaPermission();return;}
                String[] missing=permissions.stream().filter(p->checkSelfPermission(p)!=PackageManager.PERMISSION_GRANTED).toArray(String[]::new);
                if(missing.length==0)finishMediaPermission();else{mediaRuntimePending=true;requestPermissions(missing,MEDIA_REQUEST);}
            }).setNegativeButton(R.string.phone_cancel,(d,w)->{if(mediaRequest==request)denyMediaPermission();})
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
        String[] choices={
            getString(warning == null ? R.string.workspace_embedded : R.string.workspace_server_hint),
            getString(R.string.workspace_local_api), getString(R.string.workspace_server), getString(R.string.workspace_cloud)
        };
        MysticActions.show(this,getString(R.string.workspace_compute),choices,new int[]{R.drawable.action_cpu,R.drawable.action_link,R.drawable.action_cloud,R.drawable.action_world},index->{
            switch(index){
                case 0:startActivity(new Intent(this,EmbeddedModelActivity.class));break;
                case 1:startActivity(new Intent(this,LocalModelActivity.class));break;
                case 2:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant");break;
                case 3:web.loadUrl(MobileRoutes.ORIGIN+"/audit-portal/assistant?tab=compute");break;
            }
        });
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private void scanQr() {
        new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt(getString(R.string.workspace_scan_prompt)).setBeepEnabled(false)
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
        else Toast.makeText(this, R.string.workspace_bad_qr, Toast.LENGTH_SHORT).show();
    }

    private void openSpatialBrowser() {
        new PhoneUi(this).dialog().setTitle(R.string.workspace_spatial)
            .setMessage(R.string.workspace_spatial_confirm)
            .setPositiveButton(R.string.workspace_open,(dialog,which)->{
                Intent external=new Intent(Intent.ACTION_VIEW,Uri.parse(MobileRoutes.ORIGIN+"/audit-portal/assistant?tab=spatial"));
                external.setPackage("com.android.chrome");
                try{startActivity(external);}
                catch(android.content.ActivityNotFoundException ex){Toast.makeText(this,R.string.workspace_ar_browser,Toast.LENGTH_LONG).show();}
            }).setNegativeButton(R.string.phone_cancel,null).show();
    }

    private void openReleasePage() {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES))); }
        catch (android.content.ActivityNotFoundException ex) {
            Toast.makeText(this, R.string.workspace_no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    private void showTools() {
        followWorkspace(web.getUrl());
        MysticActions sheet = new MysticActions(this);
        sheet.section(R.string.workspace_navigation);
        sheet.add(getString(R.string.workspace_workspace_action, MobileNavigation.workspaceName(workspace)), R.drawable.action_switch, this::chooseWorkspace);
        int[] fallbackMarks={R.drawable.nav_chat,R.drawable.nav_assistant,R.drawable.nav_phone,R.drawable.nav_saved};
        for (int i=0; i<MobileNavigation.MORE; i++) {
            if (navigation.item(i).getVisibility()==android.view.View.GONE)
                sheet.add(navigation.item(i).getTooltipText().toString(), fallbackMarks[i], navigation.item(i)::performClick);
        }
        sheet.add(R.string.workspace_home, R.drawable.action_home, () -> web.loadUrl(MobileWorkspace.home(workspace)));
        sheet.add(R.string.workspace_profile, R.drawable.action_profile, () -> web.loadUrl(MobileNavigation.profile(workspace)));
        sheet.add(R.string.workspace_organizations, R.drawable.action_sites, () -> web.loadUrl(MobileNavigation.organizations(workspace)));
        sheet.add(R.string.workspace_back, R.drawable.action_back, () -> { if(web.canGoBack()) web.goBack(); });
        sheet.add(R.string.workspace_reload, R.drawable.action_refresh, web::reload);
        sheet.section(R.string.workspace_features);
        if (BuildConfig.HAS_MINI) sheet.add(R.string.workspace_mini, R.drawable.action_moon, () -> {
            chibi.close();
            startActivity(new Intent(this, MiniVrmActivity.class));
        });
        sheet.add(R.string.workspace_scan, R.drawable.action_qr, this::scanQr);
        sheet.add(R.string.workspace_compute, R.drawable.action_cpu, this::chooseInference);
        sheet.add(R.string.workspace_rift, R.drawable.action_rift, this::chooseRift);
        sheet.add(R.string.workspace_creator, R.drawable.action_pen, () -> web.loadUrl(MobileRoutes.resolve("mysticego://open/audit-creator")));
        sheet.add(R.string.workspace_funding, R.drawable.action_funding, () -> web.loadUrl(MobileRoutes.resolve("mysticego://open/orchestra-funding")));
        sheet.add(R.string.workspace_browser, R.drawable.action_world, () -> startActivityForResult(new Intent(this, BrowserActivity.class),315));
        sheet.section(R.string.workspace_phone_section);
        sheet.add(R.string.workspace_pair, R.drawable.action_pair, () -> {
            chibi.close();
            startActivity(new Intent(this, MobileAgentActivity.class));
        });
        sheet.add(R.string.workspace_network, R.drawable.action_sim, this::showNetwork);
        sheet.add("SMS", R.drawable.action_mail, () -> startActivity(new Intent(this, SmsActivity.class)));
        sheet.section(R.string.workspace_account);
        boolean orchestra = MobileWorkspace.ORCHESTRA.equals(workspace);
        Runnable security = () -> web.loadUrl(MobileRoutes.resolve("mysticego://open/"+(orchestra?"orchestra-security":"audit-security")));
        sheet.add(R.string.workspace_security, R.drawable.action_shield, security);
        sheet.add(R.string.workspace_notifications, R.drawable.action_bell, () -> web.loadUrl(MobileRoutes.resolve(
                "mysticego://open/"+(orchestra?"notifications":"audit-notifications"))));
        sheet.add(R.string.workspace_link, R.drawable.action_link, security);
        sheet.add("DarkIdentity", R.drawable.action_moon, () -> startActivity(new Intent(this, DarkIdentityActivity.class)));
        sheet.show(getString(R.string.workspace_menu));
    }

    private void chooseWorkspace(){
        String[] modes={MobileWorkspace.AUDIT,MobileWorkspace.ORCHESTRA,"agent"};
        String[] labels={"Audit","Orchestra","Agent / Local"};
        String[] details={getString(R.string.workspace_personal),getString(R.string.workspace_studio),
            getString(R.string.workspace_work)};
        for(int i=0;i<modes.length;i++){
            if(workspace.equals(modes[i]))labels[i]=getString(R.string.workspace_current,labels[i]);
        }
        MysticActions.show(this,getString(R.string.workspace_space),labels,new int[]{R.drawable.nav_assistant,R.drawable.action_sites,R.drawable.action_pair},details,index->{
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
        if(value==null||value.trim().isEmpty())return getString(R.string.workspace_unknown);
        String clean=value.replaceAll("\\p{Cntrl}","");return clean.substring(0,Math.min(100,clean.length()));
    }
    private void showNetwork(){
        android.telephony.TelephonyManager tm=getSystemService(android.telephony.TelephonyManager.class);
        String report=info(R.string.workspace_active_network,
                wifiConnected()?"Wi-Fi":getString(R.string.workspace_network_other));
        if(tm!=null)try{
            report+="\n"+info(R.string.workspace_sim_operator,operatorText(tm.getSimOperatorName()))
                +"\n"+info(R.string.workspace_current_operator,operatorText(tm.getNetworkOperatorName()))
                +"\n"+info(R.string.workspace_sim_country,operatorText(tm.getSimCountryIso()))
                +"\n"+info(R.string.workspace_network_country,operatorText(tm.getNetworkCountryIso()));
        }catch(SecurityException|UnsupportedOperationException ignored){
            report+="\n"+getString(R.string.workspace_no_operator);
        }
        new PhoneUi(this).dialog().setTitle(R.string.workspace_network)
            .setMessage(report+"\n\n"+getString(R.string.workspace_network_private))
            .setPositiveButton(R.string.phone_close,null).show();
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
