package ru.isdarkline.mysticego;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A private local snapshot, refreshed from the Android phonebook. */
final class PhoneBook {
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    static final class Contact {
        final String name;
        final ArrayList<String> numbers=new ArrayList<>();
        Contact(String name){this.name=name;}
    }
    interface Listener { void loaded(ArrayList<Contact> contacts, boolean available); }

    static void refresh(Context context){refresh(context,null);}

    static void refresh(Context context, Listener listener){
        Context app=context.getApplicationContext();
        worker.execute(()->{
            AtomicFile snapshot=new AtomicFile(new File(app.getNoBackupFilesDir(),"contacts.vcf"));
            java.util.LinkedHashMap<Long,Contact> contacts=new java.util.LinkedHashMap<>();
            boolean available=false;
            if(app.checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED){
                try(Cursor cursor=app.getContentResolver().query(Phone.CONTENT_URI,
                    new String[]{Phone.DISPLAY_NAME,Phone.NUMBER,Phone.CONTACT_ID},null,null,Phone.DISPLAY_NAME+" ASC")){
                    if(cursor!=null){
                        FileOutputStream out=snapshot.startWrite();
                        try{
                            while(cursor.moveToNext()){
                                String raw=cursor.getString(1);
                                if(raw==null)continue;
                                String number=android.telephony.PhoneNumberUtils.stripSeparators(raw);
                                if(!PhoneContactCard.validNumber(number))continue;
                                String name=cursor.getString(0);
                                if(name==null || name.trim().isEmpty())name=number;
                                name=name.replaceAll("\\p{Cntrl}"," ").trim();
                                if(name.length()>100)name=name.substring(0,100);
                                out.write(PhoneContactCard.encode(name,number).getBytes(StandardCharsets.UTF_8));
                                long id=cursor.getLong(2);
                                Contact contact=contacts.get(id);
                                if(contact==null){contact=new Contact(name);contacts.put(id,contact);}
                                if(!contact.numbers.contains(number))contact.numbers.add(number);
                            }
                            snapshot.finishWrite(out);
                            available=true;
                        }finally{if(!available)snapshot.failWrite(out);}
                    }
                }catch(SecurityException ex){snapshot.delete();}catch(IOException ex){android.util.Log.w("PhoneBook","Не удалось обновить локальные контакты");}
            }else snapshot.delete();
            if(listener!=null){
                boolean ready=available;
                new android.os.Handler(app.getMainLooper()).post(()->listener.loaded(new ArrayList<>(contacts.values()),ready));
            }
        });
    }
}
