package ru.isdarkline.mysticego;

import android.content.ContentResolver;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract.Contacts;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.util.WeakHashMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Activity-scoped, memory-only loader. Call load and clear on the main thread. */
final class ContactPhotos {
    private static final int CACHE_BYTES=3*1024*1024;
    private final Context app;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor worker=new ThreadPoolExecutor(0,1,15,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(48),new ThreadPoolExecutor.DiscardOldestPolicy());
    private final WeakHashMap<ImageView,Request> bindings=new WeakHashMap<>();
    private final LruCache<String,Bitmap> cache=new LruCache<String,Bitmap>(CACHE_BYTES){
        @Override protected int sizeOf(String key,Bitmap image){return image.getAllocationByteCount();}
    };

    ContactPhotos(Context context){app=context.getApplicationContext();}

    void load(PhoneBook.Contact contact,ImageView target,boolean large){
        Request previous=bindings.remove(target);
        if(previous!=null)previous.cancel();
        target.setImageDrawable(null);
        if(!PhoneBook.canRead(app)){clear();return;}
        if(contact==null||contact.lookup==null)return;
        String key=(large?"large:":"small:")+contact.lookup;
        Request request=new Request(target,contact.lookup,large,key);
        bindings.put(target,request);
        Bitmap cached=cache.get(key);
        if(cached!=null)target.setImageBitmap(cached);
        else worker.execute(request);
    }

    void clear(){
        for(Request request:bindings.values()){
            request.cancel();
            ImageView target=request.view.get();
            if(target!=null)target.setImageDrawable(null);
        }
        bindings.clear();
        worker.getQueue().clear();
        cache.evictAll();
    }

    private void checkAccessOnMain(){
        main.post(()->{if(!PhoneBook.canRead(app))clear();});
    }

    private final class Request implements Runnable {
        final WeakReference<ImageView> view;
        final Uri lookup;
        final boolean large;
        final String key;
        volatile boolean cancelled;

        Request(ImageView target,Uri lookup,boolean large,String key){
            view=new WeakReference<>(target);
            this.lookup=lookup;
            this.large=large;
            this.key=key;
        }

        void cancel(){cancelled=true;worker.remove(this);}

        @Override public void run(){
            if(cancelled||view.get()==null)return;
            if(!PhoneBook.canRead(app)){checkAccessOnMain();return;}
            try(InputStream source=open(lookup,large)){
                if(cancelled||source==null)return;
                Bitmap image=decode(source,large?512:192);
                if(cancelled||image==null)return;
                main.post(()->{
                    ImageView target=view.get();
                    if(cancelled||target==null||bindings.get(target)!=this)return;
                    if(!PhoneBook.canRead(app)){clear();return;}
                    cache.put(key,image);
                    target.setImageBitmap(image);
                });
            }catch(SecurityException denied){
                checkAccessOnMain();
            }catch(IOException|RuntimeException ignored){
                // Missing or unreadable photo. Keep the initials and never log provider data.
            }
        }
    }

    private InputStream open(Uri lookup,boolean large) throws IOException {
        ContentResolver resolver=app.getContentResolver();
        Uri current=Contacts.lookupContact(resolver,lookup);
        if(current==null)return null;
        if(!PhoneBook.canRead(app))throw new SecurityException();
        return Contacts.openContactPhotoInputStream(resolver,current,large);
    }

    private static Bitmap decode(InputStream source,int limit) throws IOException {
        // Bound header buffering and subsample before allocating any image pixels.
        BufferedInputStream stream=new BufferedInputStream(source);
        stream.mark(256*1024);
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inJustDecodeBounds=true;
        BitmapFactory.decodeStream(stream,null,options);
        int side=Math.max(options.outWidth,options.outHeight);
        if(options.outWidth<=0||options.outHeight<=0||side>16384)return null;
        stream.reset();
        options.inJustDecodeBounds=false;
        options.inScaled=false;
        options.inSampleSize=1;
        while(side>limit*options.inSampleSize)options.inSampleSize*=2;
        Bitmap image=BitmapFactory.decodeStream(stream,null,options);
        if(image==null||image.getWidth()>limit||image.getHeight()>limit)return null;
        return image;
    }
}
