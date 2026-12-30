package ru.isdarkline.mysticego;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.telephony.PhoneNumberUtils;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A private local snapshot, refreshed from the Android phonebook. */
final class PhoneBook {
    static final String LINKS="audit-contact-links";
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final String[] COLUMNS={Phone.DISPLAY_NAME,Phone.NUMBER,Phone.CONTACT_ID,
        Phone.TYPE,Phone.LABEL,Phone.LOOKUP_KEY,Phone.NORMALIZED_NUMBER};
    static final class Contact {
        final String name;
        // The lookup URI and type labels are only used in memory by the native contact sheet.
        final Uri lookup;
        final LinkedHashMap<String,String> numbers=new LinkedHashMap<>();
        Contact(String name,Uri lookup){this.name=name;this.lookup=lookup;}
    }
    interface Listener { void loaded(ArrayList<Contact> contacts, boolean available); }

    static boolean canRead(Context app){
        return app.checkSelfPermission(Manifest.permission.READ_CONTACTS)==PackageManager.PERMISSION_GRANTED;
    }

    private static Cursor query(Context app){
        return app.getContentResolver().query(Phone.CONTENT_URI,COLUMNS,null,null,Phone.DISPLAY_NAME+" ASC");
    }

    private static String displayText(String raw,String fallback){
        String text=raw==null?"":raw.replaceAll("\\p{Cntrl}"," ").trim();
        if(text.isEmpty())return fallback;
        if(text.length()<=100)return text;
        return text.substring(0,Character.isHighSurrogate(text.charAt(99))?99:100);
    }

    private static ArrayList<Contact> read(Context app,Cursor cursor){
        LinkedHashMap<Long,Contact> contacts=new LinkedHashMap<>();
        while(cursor.moveToNext()){
            String raw=cursor.getString(1);
            if(raw==null||cursor.isNull(2))continue;
            String number=PhoneNumberUtils.stripSeparators(raw);
            if(!PhoneContactCard.validNumber(number))continue;
            String normalized=cursor.getString(6);
            if(PhoneContactCard.validNumber(normalized))number=normalized;
            long id=cursor.getLong(2);
            Contact contact=contacts.get(id);
            if(contact==null){
                String key=cursor.getString(5);
                Uri lookup=id>0 && key!=null && !key.trim().isEmpty()
                    ? ContactsContract.Contacts.getLookupUri(id,key) : null;
                contact=new Contact(displayText(cursor.getString(0),number),lookup);
                contacts.put(id,contact);
            }
            if(contact.numbers.containsKey(number))continue;
            int type=cursor.isNull(3)?Phone.TYPE_OTHER:cursor.getInt(3);
            String custom=type==Phone.TYPE_CUSTOM?displayText(cursor.getString(4),"Другой"):null;
            CharSequence label=Phone.getTypeLabel(app.getResources(),type,custom);
            contact.numbers.put(number,displayText(label.toString(),"Другой"));
        }
        return new ArrayList<>(contacts.values());
    }

    private static void write(Context app,AtomicFile snapshot,ArrayList<Contact> contacts) throws IOException {
        FileOutputStream out=snapshot.startWrite();
        boolean written=false;
        try{
            for(Contact contact:contacts){
                String card=PhoneContactCard.encode(contact.name,new ArrayList<>(contact.numbers.keySet()));
                out.write(card.getBytes(StandardCharsets.UTF_8));
            }
            if(!canRead(app))throw new SecurityException();
            snapshot.finishWrite(out);
            written=true;
        }finally{if(!written)snapshot.failWrite(out);}
    }

    static void refresh(Context context){refresh(context,null);}

    static void refresh(Context context, Listener listener){
        Context app=context.getApplicationContext();
        worker.execute(()->{
            AtomicFile snapshot=new AtomicFile(new File(app.getNoBackupFilesDir(),"contacts.vcf"));
            ArrayList<Contact> contacts=null;
            if(canRead(app)){
                try(Cursor cursor=query(app)){
                    if(cursor!=null){
                        ArrayList<Contact> grouped=read(app,cursor);
                        if(!canRead(app))throw new SecurityException();
                        write(app,snapshot,grouped);
                        contacts=grouped;
                    }
                }catch(SecurityException ex){snapshot.delete();contacts=null;}
                catch(IOException|RuntimeException ex){android.util.Log.w("PhoneBook","Не удалось обновить локальные контакты");}
            }
            if(!canRead(app)){
                snapshot.delete();contacts=null;
                app.getSharedPreferences(LINKS,Context.MODE_PRIVATE).edit().clear().apply();
            }
            if(listener!=null){
                ArrayList<Contact> result=contacts;
                new android.os.Handler(app.getMainLooper()).post(()->{
                    boolean ready=result!=null && canRead(app);
                    listener.loaded(ready?result:new ArrayList<>(),ready);
                });
            }
        });
    }
}
