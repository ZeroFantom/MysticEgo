package ru.isdarkline.mysticego;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.lang.ref.WeakReference;
import java.net.URI;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Single-flight, foreground queries from the phone screen. No contact data leaves Android. */
final class AuditCardBridge {
    static final class Peer {
        final String id,name,rank;
        final int portrait;
        Peer(String id,String name,String rank,int portrait){
            this.id=id;this.name=name;this.rank=rank;this.portrait=portrait;
        }
    }
    static final class Reply {
        final String owner;
        final LinkedHashMap<String,Peer> people=new LinkedHashMap<>();
        Reply(String owner){this.owner=owner;}
    }
    private static WeakReference<AuditCardBridge> current=new WeakReference<>(null);
    static AuditCardBridge current(){return current.get();}
    private final WebView web;
    private final Supplier<String> workspace;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private String pending,operation,owner,peer;
    private Consumer<Reply> callback;
    private final Runnable timeout=()->finish(null);
    private Runnable invalidate,caller;
    private boolean enabled;

    AuditCardBridge(WebView web,Supplier<String> workspace){
        this.web=web;
        this.workspace=workspace;
        current=new WeakReference<>(this);
        try{
            if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)||
               !WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE))return;
            WebViewCompat.addWebMessageListener(web,"MysticEgoAuditCards",Collections.singleton(MobileRoutes.ORIGIN),
                (view,message,origin,mainFrame,reply)->{
                    if(view!=web||!mainFrame||!available()||
                       !(MobileRoutes.ORIGIN.equals(origin.toString())||(MobileRoutes.ORIGIN+"/").equals(origin.toString()))||
                       message.getType()!=WebMessageCompat.TYPE_STRING||
                       (message.getPorts()!=null&&message.getPorts().length!=0))return;
                    receive(message.getData());
                });
            enabled=true;
        }catch(RuntimeException|LinkageError unavailable){enabled=false;}
    }

    boolean available(){
        if(!enabled||current()!=this||!MobileWorkspace.AUDIT.equals(workspace.get()))return false;
        String url=web.getUrl();
        if(!MobileRoutes.trustedPage(url))return false;
        try{
            URI uri=URI.create(url);
            String path=uri.getRawPath();
            return path.startsWith("/audit-portal/")&&!path.contains("%")&&uri.normalize().getRawPath().equals(path);
        }catch(RuntimeException ignored){return false;}
    }
    void reset(){finish(null);if(invalidate!=null)invalidate.run();if(caller!=null)caller.run();}
    void destroy(){enabled=false;reset();invalidate=null;caller=null;if(current()==this)current.clear();}
    void watch(Runnable listener){invalidate=listener;}
    boolean idle(){return pending==null;}
    void watchCaller(Runnable listener){caller=listener;}
    void cancel(){timer.removeCallbacks(timeout);pending=operation=owner=peer=null;callback=null;}
    private void finish(Reply result){
        Consumer<Reply> destination=callback;
        cancel();
        if(destination!=null)destination.accept(result);
    }
    void owner(Consumer<Reply> done){send("owner",null,null,done);}
    void list(Consumer<Reply> done){send("list",null,null,done);}
    void detail(String owner,String peer,Consumer<Reply> done){send("detail",owner,peer,done);}
    private void send(String operation,String owner,String peer,Consumer<Reply> done){
        cancel();
        if(!available()||!WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)){done.accept(null);return;}
        this.operation=operation;this.owner=owner;this.peer=peer;callback=done;pending=UUID.randomUUID().toString();
        try{
            JSONObject request=new JSONObject().put("request",pending).put("op",operation);
            if(peer!=null)request.put("owner",owner).put("id",peer);
            timer.postDelayed(timeout,9500);
            WebViewCompat.postWebMessage(web,new WebMessageCompat(request.toString()),Uri.parse(MobileRoutes.ORIGIN));
        }catch(JSONException|RuntimeException failure){finish(null);}
    }
    private static String uuid(String value){
        UUID parsed=UUID.fromString(value);
        if(!parsed.toString().equalsIgnoreCase(value)||(parsed.getMostSignificantBits()|parsed.getLeastSignificantBits())==0)
            throw new IllegalArgumentException();
        return parsed.toString();
    }
    private static int image(String file){
        return switch(file){
            case "ether-portrait-v1-archivist.webp" -> R.drawable.audit_archivist;
            case "ether-portrait-v1-cartographer.webp" -> R.drawable.audit_cartographer;
            case "ether-portrait-v1-keeper.webp" -> R.drawable.audit_keeper;
            case "ether-portrait-v1-traveller.webp" -> R.drawable.audit_traveller;
            default -> 0;
        };
    }
    private void receive(String payload){
        if(payload==null||payload.length()>48000)return;
        try{
            JSONObject message=new JSONObject(payload);
            String op=message.getString("op");
            if("reset".equals(op)&&!message.has("request")){reset();return;}
            if(pending==null||!pending.equals(message.optString("request")))return;
            if("reset".equals(op)){finish(null);return;}
            String account=uuid(message.getString("owner"));
            boolean detail=peer!=null;
            if(!op.equals(operation)||(detail&&!account.equals(owner)))return;
            Reply result=new Reply(account);
            if("owner".equals(op)){finish(result);return;}
            JSONArray entries=detail?new JSONArray().put(message):message.getJSONArray("people");
            if(entries.length()>200)return;
            for(int i=0;i<entries.length();i++){
                JSONObject row=entries.getJSONObject(i);
                String id=uuid(row.getString("id"));
                String name=row.getString("name").trim();
                if(id.equals(account)||result.people.containsKey(id)||detail&&!peer.equals(id)||
                   name.isEmpty()||name.length()>64||name.matches("(?s).*[\\p{Cntrl}\\p{Cf}].*"))return;
                String rank=detail?row.optString("rank",""):"";
                if(!rank.matches("F|E|D|C|B|A|S|SS|SSS"))rank="";
                result.people.put(id,new Peer(id,name,rank,detail?image(row.optString("portrait","")):0));
            }
            finish(result);
        }catch(JSONException|IllegalArgumentException ignored){/* Ignore malformed or stale replies. */}
    }
}
