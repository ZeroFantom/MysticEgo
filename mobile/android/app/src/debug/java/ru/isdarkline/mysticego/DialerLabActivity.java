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
        TextView title=new TextView(this);MysticUi.title(title,"Входящие звонки",26);root.addView(title);
        TextView note=new TextView(this);MysticUi.body(note,"Экспериментальная системная звонилка. Только тестовое устройство без зависимости от важных звонков. Верните штатную звонилку после испытаний.");root.addView(note);
        Button preview=new Button(this);preview.setText("Предпросмотр карточки звонка");MysticUi.button(preview,true);
        preview.setOnClickListener(v->startActivity(new Intent(this,CallerPreviewActivity.class)));root.addView(preview);
        Button contacts=new Button(this);contacts.setText("Фото из контактов");MysticUi.button(contacts,false);
        contacts.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED){
                Toast.makeText(this,"Фото контактов доступны",Toast.LENGTH_SHORT).show();return;
            }
            new AlertDialog.Builder(this).setTitle("Фото входящих звонков")
                .setMessage("Для поиска по номеру нужен доступ к контактам. Адресная книга и снимки остаются на телефоне.")
                .setPositiveButton("Разрешить",(d,w)->requestPermissions(new String[]{Manifest.permission.READ_CONTACTS},903))
                .setNegativeButton("Отмена",null).show();
        });root.addView(contacts);

        Button history=new Button(this);history.setText("История звонков");MysticUi.button(history,false);history.setOnClickListener(v->startActivity(new Intent(this,CallHistoryLabActivity.class)));root.addView(history);
        Button setup=new Button(this);setup.setText("Выбрать MysticEgo для звонков");MysticUi.button(setup,false);setup.setOnClickListener(v->prepare());root.addView(setup);
        Button settings=new Button(this);settings.setText("Приложения по умолчанию");MysticUi.button(settings,false);settings.setOnClickListener(v->startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)));root.addView(settings);
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.addView(root);
        setContentView(scroll);MysticUi.safeInsets(scroll,0);scroll.requestApplyInsets();
    }
    private boolean ready(NotificationManager nm){
        if(nm==null||!nm.areNotificationsEnabled())return false;
        android.app.NotificationChannel channel=nm.getNotificationChannel(InCallLabService.INCOMING);
        return (channel==null||channel.getImportance()>=NotificationManager.IMPORTANCE_HIGH)
            &&(Build.VERSION.SDK_INT<34||nm.canUseFullScreenIntent());
    }
    @Override protected void onResume(){
        super.onResume();
        if(isFinishing()||Build.VERSION.SDK_INT<29)return;
        RoleManager roles=getSystemService(RoleManager.class);
        if(roles!=null&&roles.isRoleHeld(RoleManager.ROLE_DIALER)&&!ready(getSystemService(NotificationManager.class))){
            new AlertDialog.Builder(this).setTitle("Вызовы могут не отображаться")
                .setMessage("Проверьте уведомления входящих звонков или верните штатный телефон.")
                .setPositiveButton("Приложения по умолчанию",(d,w)->startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)))
                .setNegativeButton("Закрыть",null).show();
        }
    }
    private void prepare(){
        if(Build.VERSION.SDK_INT<29){new AlertDialog.Builder(this).setMessage("Пилот ROLE_DIALER требует Android 10+.").setPositiveButton("Закрыть",null).show();return;}
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},901);return;
        }
        if(!ready(nm)){
            new AlertDialog.Builder(this).setMessage("В настройках Android включите уведомления приложения, высокую важность входящих звонков и полноэкранный показ вызовов.").setPositiveButton("Закрыть",null).show();return;
        }
        RoleManager roles=getSystemService(RoleManager.class);
        if(roles==null||!roles.isRoleAvailable(RoleManager.ROLE_DIALER))return;
        if(roles.isRoleHeld(RoleManager.ROLE_DIALER)){startActivity(new Intent(this,InCallLabActivity.class));return;}
        new AlertDialog.Builder(this).setTitle("Только тестовая SIM")
            .setMessage("Входящие и текущие вызовы будут обслуживаться экспериментальным интерфейсом. Не используйте на основном телефоне. После проверки восстановите штатное приложение.")
            .setPositiveButton("Продолжить",(d,w)->startActivityForResult(roles.createRequestRoleIntent(RoleManager.ROLE_DIALER),902)).setNegativeButton("Отмена",null).show();
    }
}
