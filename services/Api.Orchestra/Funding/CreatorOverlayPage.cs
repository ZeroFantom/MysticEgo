namespace MysticEgo.Api.Orchestra.Funding;

internal static class CreatorOverlayPage
{
    internal static string Render(string nonce)=>"""
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>MysticEgo Creator Overlay</title>
<style nonce="NONCE">html,body{margin:0;background:transparent;color:#fff;font:600 24px system-ui}main{margin:12px;padding:18px;border-radius:18px;background:rgba(25,18,39,.87);overflow-wrap:anywhere}h1{font-size:1.1em;margin:0 0 12px}p{margin:8px 0}progress{width:100%;height:16px;accent-color:#a78bfa} [hidden]{display:none!important}</style></head>
<body><main id="overlay" hidden><h1 id="title"></h1><p id="amount"></p><progress id="progress" max="100" value="0"></progress></main>
<script nonce="NONCE">const token=location.hash.slice(1),root=document.getElementById('overlay'),title=document.getElementById('title'),amount=document.getElementById('amount'),progress=document.getElementById('progress');
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
async function refresh(){let timer;try{const c=new AbortController();timer=setTimeout(()=>c.abort(),5000);const response=await fetch('/api/v1/public/creator-overlay/read',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),signal:c.signal});if(!response.ok)throw Error();const g=await response.json();if(typeof g.title!=='string'||!Number.isSafeInteger(g.target)||g.target<=0||!Number.isSafeInteger(g.raised)||g.raised<0)throw Error();title.textContent=g.title;amount.textContent=money(g.raised)+' / '+money(g.target);progress.value=Math.min(100,g.raised/g.target*100);root.hidden=false}catch{root.hidden=true;title.textContent='';amount.textContent='';progress.value=0}finally{clearTimeout(timer);setTimeout(refresh,5000)}}
if(/^[a-f0-9]{64}$/.test(token))refresh();</script></body></html>
""".Replace("NONCE",nonce,StringComparison.Ordinal);
}
