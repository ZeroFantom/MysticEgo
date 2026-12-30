package ru.isdarkline.mysticego;

import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import java.util.ArrayList;

/** Browser UI runs in its own process. Search history contains only typed search terms. */
public final class BrowserActivity extends ComponentActivity {
    private static boolean initialized;
    private SQLiteDatabase db;
    private WebView browser;
    private EditText address;
    private ListView history;
    private TextView status;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=28&&!initialized){
            WebView.setDataDirectorySuffix("standalone_browser");
            initialized=true;
        }
        db=openOrCreateDatabase("browser-searches.db",MODE_PRIVATE,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS searches (id INTEGER PRIMARY KEY, term TEXT UNIQUE NOT NULL)");
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(MysticUi.BACK);
        MysticUi.safeInsets(root,0);
        LinearLayout bar=new LinearLayout(this);
        int pad=MysticUi.dp(this,8);
        bar.setPadding(pad,pad,pad,pad);
        address=new EditText(this);
        address.setHint("Поиск или HTTPS-адрес");
        address.setTextSize(15);
        address.setSingleLine(true);
        address.setSelectAllOnFocus(true);
        address.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(2048)});
        address.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_GO);
        address.setOnEditorActionListener((v,id,event)->{open();return true;});
        bar.addView(address,new LinearLayout.LayoutParams(0,-2,1));
        Button go=new Button(this);
        MysticUi.button(go,true);go.setText("→");go.setContentDescription("Открыть");
        go.setOnClickListener(v->open());
        bar.addView(go,new LinearLayout.LayoutParams(MysticUi.dp(this,48),MysticUi.dp(this,48)));
        Button menu=new Button(this);MysticUi.button(menu,false);
        menu.setText("⋮");menu.setContentDescription("Меню браузера");
        menu.setOnClickListener(v->MysticActions.show(this,"Браузер",new String[]{"История запросов","Очистить историю запросов"},
            new int[]{R.drawable.action_refresh,R.drawable.chibi_close},index->{
                if(index==0){showHistory();return;}
                new android.app.AlertDialog.Builder(this).setTitle("Удалить историю запросов?")
                    .setPositiveButton("Удалить",(dialog,i)->{db.delete("searches",null,null);showHistory();})
                    .setNegativeButton("Отмена",null).show();
            }));
        bar.addView(menu);
        root.addView(bar);
        status=new TextView(this);
        MysticUi.body(status,"История запросов");
        status.setPadding(pad,0,pad,0);
        root.addView(status);
        history=new ListView(this);
        root.addView(history,new LinearLayout.LayoutParams(-1,0,1));
        if(Build.VERSION.SDK_INT>=28){
            browser=new WebView(this);
            WebSettings settings=browser.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setGeolocationEnabled(false);
            CookieManager.getInstance().setAcceptThirdPartyCookies(browser,false);
            browser.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                    return !https(request.getUrl());
                }
                @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){
                    if(!https(Uri.parse(url))){view.stopLoading();return;}
                    address.setText(url);
                }
            });
            root.addView(browser,new LinearLayout.LayoutParams(-1,0,1));
        }
        setContentView(root);
        showHistory();
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(browser!=null&&browser.getVisibility()==View.VISIBLE){
                    if(browser.canGoBack())browser.goBack();else showHistory();
                }else finish();
            }
        });
    }
    private static boolean https(Uri uri){return "https".equalsIgnoreCase(uri.getScheme())&&uri.getHost()!=null&&uri.getUserInfo()==null;}
    private void showHistory(){
        if(browser!=null)browser.setVisibility(View.GONE);
        history.setVisibility(View.VISIBLE);
        status.setVisibility(View.VISIBLE);
        ArrayList<String> terms=new ArrayList<>();
        try(Cursor c=db.rawQuery("SELECT term FROM searches ORDER BY id DESC LIMIT 100",null)){
            while(c.moveToNext())terms.add(c.getString(0));
        }
        status.setText(terms.isEmpty()?"Пока нет сохранённых запросов":"История запросов");
        history.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_list_item_1,terms));
        history.setOnItemClickListener((parent,view,index,id)->{
            String term=terms.get(index);
            MysticActions.show(this,term,new String[]{"Повторить поиск","Обсудить с ассистентом"},new int[]{R.drawable.action_refresh,R.drawable.nav_assistant},action->{
                if(action==0){address.setText(term);open();}
                else{setResult(RESULT_OK,new Intent().putExtra("term",term));finish();}
            });
        });
    }
    private void open(){
        String raw=address.getText().toString().trim();
        if(raw.isEmpty())return;
        Uri uri=Uri.parse(raw);
        if(uri.getScheme()==null&&android.util.Patterns.WEB_URL.matcher(raw).matches())uri=Uri.parse("https://"+raw);
        if(uri.getScheme()!=null&&!https(uri)){address.setError("Нужен адрес HTTPS");return;}
        if(!https(uri)){
            ContentValues row=new ContentValues();
            row.put("term",raw);
            db.beginTransaction();
            try{
                db.insertWithOnConflict("searches",null,row,SQLiteDatabase.CONFLICT_REPLACE);
                db.execSQL("DELETE FROM searches WHERE id NOT IN (SELECT id FROM searches ORDER BY id DESC LIMIT 100)");
                db.setTransactionSuccessful();
            }finally{db.endTransaction();}
            uri=Uri.parse("https://duckduckgo.com/").buildUpon().appendQueryParameter("q",raw).build();
        }
        getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(),0);
        if(browser==null){
            try{startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(android.content.ActivityNotFoundException ex){address.setError("Браузер недоступен");}
            showHistory();return;
        }
        history.setVisibility(View.GONE);status.setVisibility(View.GONE);browser.setVisibility(View.VISIBLE);
        browser.loadUrl(uri.toString());
    }
    @Override protected void onDestroy(){
        if(browser!=null){((android.view.ViewGroup)browser.getParent()).removeView(browser);browser.destroy();}
        db.close();super.onDestroy();
    }
}
