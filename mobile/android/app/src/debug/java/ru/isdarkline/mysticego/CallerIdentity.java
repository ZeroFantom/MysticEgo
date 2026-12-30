package ru.isdarkline.mysticego;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.Contacts;
import android.provider.ContactsContract.PhoneLookup;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Reads one candidate on a worker. Ambiguous numbers must never show somebody else's portrait. */
final class CallerIdentity {
    private CallerIdentity(){}
    static final ExecutorService worker=Executors.newSingleThreadExecutor();
    static PhoneBook.Contact find(Context app,String number){
        if(!PhoneBook.canRead(app)||!PhoneContactCard.validNumber(number))return null;
        Uri uri=Uri.withAppendedPath(PhoneLookup.CONTENT_FILTER_URI,Uri.encode(number));
        String[] columns={PhoneLookup.CONTACT_ID,PhoneLookup.LOOKUP_KEY,PhoneLookup.DISPLAY_NAME,
            PhoneLookup.NUMBER,PhoneLookup.NORMALIZED_NUMBER};
        try(Cursor c=app.getContentResolver().query(uri,columns,null,null,null)){
            if(c==null)return null;
            PhoneBook.Contact found=null;
            while(c.moveToNext()){
                if(!CallerPolicy.sameNumber(number,c.getString(3),c.getString(4)))continue;
                long id=c.getLong(0);
                String key=c.getString(1);
                if(id<=0||key==null||key.trim().isEmpty())return null;
                Uri lookup=Contacts.getLookupUri(id,key);
                if(found!=null&&!lookup.equals(found.lookup))return null;
                String name=CallerPolicy.label(c.getString(2));
                found=new PhoneBook.Contact(name.isEmpty()?number:name,lookup);
            }
            return PhoneBook.canRead(app)?found:null;
        }catch(RuntimeException unavailable){return null;}
    }
}
