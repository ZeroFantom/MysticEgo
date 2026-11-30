package ru.isdarkline.mysticego;

import android.Manifest;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.app.role.RoleManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.telecom.TelecomManager;
import android.widget.*;
import androidx.activity.ComponentActivity;

/** Test-only entry. Never request the production default phone role. */
public final class DialerLabActivity extends ComponentActivity{
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(Intent.ACTION_DIAL.equals(getIntent().getAction())){
            Intent dial=new Intent(this,PhoneActivity.class).setAction(Intent.ACTION_DIAL).setData(getIntent().getData());startActivity(dial);finish();return;
        }
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        int p=MysticUi.dp(this,20);root.setPadding(p,p,p,p);root.setBackground(MysticUi.backdrop());
        TextView title=new TextView(this);MysticUi.title(title,"Phone Lab",28);root.addView(title);
        TextView note=new TextView(this);MysticUi.body(note,"Экспериментальная системная звонилка. Только тестовое устройство без зависимости от важных звонков. Верните штатную звонилку после испытаний.");root.addView(note);
        Button dial=new Button(this);dial.setText("Набор номера");MysticUi.button(dial,false);dial.setOnClickListener(v->startActivity(new Intent(this,PhoneActivity.class)));root.addView(dial);
        Button history=new Button(this);history.setText("История звонков");MysticUi.button(history,false);history.setOnClickListener(v->startActivity(new Intent(this,CallHistoryLabActivity.class)));root.addView(history);
        Button setup=new Button(this);setup.setText("Проверить роль телефона");MysticUi.button(setup,true);setup.setOnClickListener(v->prepare());root.addView(setup);
        Button settings=new Button(this);settings.setText("Вернуть штатное приложение");MysticUi.button(settings,false);settings.setOnClickListener(v->startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)));root.addView(settings);
        setContentView(root);MysticUi.safeInsets(root,p);root.requestApplyInsets();
    }
    private void prepare(){
        if(Build.VERSION.SDK_INT<29){new AlertDialog.Builder(this).setMessage("Пилот ROLE_DIALER требует Android 10+.").setPositiveButton("Закрыть",null).show();return;}
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},901);return;
        }
        if(nm==null||!nm.areNotificationsEnabled()||Build.VERSION.SDK_INT>=34&&!nm.canUseFullScreenIntent()){
            new AlertDialog.Builder(this).setMessage("Для теста необходимо разрешить уведомления и полноэкранные уведомления о звонках в настройках Android.").setPositiveButton("Закрыть",null).show();return;
        }
        RoleManager roles=getSystemService(RoleManager.class);
        if(roles==null||!roles.isRoleAvailable(RoleManager.ROLE_DIALER))return;
        if(roles.isRoleHeld(RoleManager.ROLE_DIALER)){startActivity(new Intent(this,InCallLabActivity.class));return;}
        new AlertDialog.Builder(this).setTitle("Только тестовая SIM")
            .setMessage("Входящие и текущие вызовы будут обслуживаться экспериментальным интерфейсом. Не используйте на основном телефоне. После проверки восстановите штатное приложение.")
            .setPositiveButton("Продолжить",(d,w)->startActivityForResult(roles.createRequestRoleIntent(RoleManager.ROLE_DIALER),902)).setNegativeButton("Отмена",null).show();
    }
}
