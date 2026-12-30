// The real assistant router and API client, fixture accounts and isolated HTTP responses.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../',import.meta.url));
const entry=root+'orchestra-memory-fixture.mjs';
const {output}=await build({root,configFile:false,logLevel:'error',build:{
  write:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}
},plugins:[{
  name:'orchestra-memory-test',resolveId:id=>id===entry?id:undefined,
  load:id=>id===entry?`
    import {createElement as h} from 'react';
    import {flushSync} from 'react-dom';
    import {createRoot} from 'react-dom/client';
    import {BrowserRouter} from 'react-router-dom';
    import {NodeApi} from './packages/sdk/src/index.ts';
    import {CTX} from './packages/ui/src/app/context.tsx';
    import {changePresentation} from './packages/ui/src/app/presentation.ts';
    import {AssistantPage} from './packages/ui/src/pages/Assistant.tsx';
    import './packages/ui/src/styles.css';
    import './packages/ui/src/app/appearance.css';
    const app=createRoot(document.getElementById('root'));
    window.language=language=>changePresentation({language});
    window.mount=(scope,mode='orchestra')=>{
      const session={token:'session-'+scope,url:location.origin,authUrl:location.origin};
      const api=new NodeApi(location.origin,()=>session.token);
      flushSync(()=>app.render(h(CTX.Provider,{value:{mode,api,session,preferenceScope:scope,portal:false}},
        h(BrowserRouter,null,h(AssistantPage)))));
    };
    window.language('ru');
    window.mount('first');
  `:undefined
}]});
const js=output.find(f=>f.type==='chunk').code;
const css=output.filter(f=>f.type==='asset'&&f.fileName.endsWith('.css')).map(f=>f.source).join('\n');
const origin='https://orchestra.invalid';
const path='/api/v1/managed/panel-assistant';
const world='/api/v1/world-ai/memory';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
  const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(7000);
  const errors=[],requests=[],downloads=[];
  page.on('download',download=>downloads.push(download.suggestedFilename()));
  let access={developer:true,owner:false}, rejectChat=false, rejectWorld=false;
  page.on('pageerror',err=>errors.push(err.message));
  const facts=Array.from({length:22},(_,i)=>({id:String(i),kind:i===1?'npc':'lore',
    content:i===1?'NPC <img src=x>':i===2?'X'.repeat(2000):'Record '+i,added:new Date().toISOString()}));
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname==='obsidian.md'||url.protocol==='obsidian:')errors.push('Unexpected request to Obsidian');
    if(url.origin!==origin)return route.abort();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html data-theme="dark"><meta charset="utf-8"><style>${css}</style><main id="root"></main>
      <script type="module" src="/fixture.js"></script></html>`});
    if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:js});
    if(!url.pathname.startsWith('/api/'))return route.abort();
    requests.push([url.pathname+url.search,req.method(),req.postData()]);
    if(url.pathname===path+'/access')return route.fulfill(access?{json:access}:{status:503,json:{error:'Unavailable'}});
    if(url.pathname===path)return route.fulfill(rejectChat?{status:403,json:{error:'Denied'}}:{json:{text:'Sample reply',view:'models'}});
    if(url.pathname===world)return route.fulfill(rejectWorld?{status:403,json:{error:'Denied'}}:{json:facts});
    return route.fulfill({status:403,json:{error:'Forbidden'}});
  });
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const editor=page.locator('.assistant-dev-compose textarea');
  const links=async()=>{
    const visible=page.locator('.orchestra-vault:visible a');
    assert.deepEqual(await visible.evaluateAll(nodes=>nodes.map(a=>[a.getAttribute('href'),a.referrerPolicy])),[
      ['obsidian://choose-vault','no-referrer'],['https://obsidian.md/download','no-referrer']
    ]);
  };
  const save=async(name,file,content,fence)=>{
    let warning='';
    const start=requests.length;
    page.once('dialog',async dialog=>{warning=dialog.message();await dialog.accept()});
    const [download]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
    assert(warning.includes('незашифрованная'));
    assert.equal(download.suggestedFilename(),file);
    const chunks=[];
    for await(const chunk of await download.createReadStream())chunks.push(chunk);
    const body=Buffer.concat(chunks).toString('utf8');
    assert(body.endsWith('\n\n'+fence+'\n'+content+'\n'+fence+'\n'));
    assert(!/session-|Sample reply|Record 21/.test(body));
    assert.deepEqual(requests.slice(start),[[path+'/access','GET',null]]);
  };
  const pin=async()=>{
    await editor.fill('Read the release');
    await button('Отправить').click();
    await button('В заметки').click();
    await page.locator('.orchestra-note').waitFor();
  };
  // Unknown and personal tabs never fall back to a personal session.
  for(const tab of ['models','persona','chat','unknown','world']){
    await page.goto(origin+'/assistant?tab='+tab);
    await editor.waitFor();
    assert.equal(await page.locator('.assistant-main-chat,.assistant-persona,.orchestra-facts,.assistant-worker').count(),0);
  }
  assert(requests.every(([url])=>url===path+'/access'));
  await pin();
  assert.equal(await page.locator('a[href="/assistant?tab=models"]').count(),0);
  await button('Вставить в черновик').click();
  assert.equal(await editor.inputValue(),'Sample reply');
  await links();
  const draft='Только черновик 👩‍💻\n````\n![[Embed]]\n<script>window.x=true</script>';
  await editor.fill(draft);
  const draftButton='Скачать черновик .md';
  const start=requests.length;
  page.once('dialog',dialog=>dialog.dismiss());
  await button(draftButton).click();
  assert.equal(requests.length,start);
  assert.deepEqual(downloads,[]);
  await save(draftButton,'MysticEgo-Orchestra-Draft.md',draft,'`````');
  assert.equal(await editor.inputValue(),draft);
  assert.deepEqual(requests.filter(([,verb])=>verb==='POST'),[[path,'POST',JSON.stringify({text:'Read the release'})]]);
  await page.evaluate(()=>window.mount('second'));
  await page.locator('.orchestra-note').waitFor({state:'detached'});
  await editor.waitFor();
  assert.equal(await editor.inputValue(),'');
  assert(!await page.locator('body').innerText().then(s=>s.includes('Sample reply')));
  await pin();
  rejectChat=true;
  await editor.fill('Denied now');
  await button('Отправить').click();
  await button('Повторить').waitFor();
  assert.equal(await page.locator('.orchestra-note,.assistant-dev-chat').count(),0);
  assert.deepEqual(requests.filter(([,verb])=>verb==='POST').map(([, ,body])=>JSON.parse(body).text),
    ['Read the release','Read the release','Denied now']);
  rejectChat=false;
  access={developer:false,owner:true};
  await page.goto(origin+'/assistant?tab=world');
  await button('Повторить').waitFor();
  assert.equal(await page.locator('.orchestra-facts,.assistant-dev-chat').count(),0);
  assert(!requests.some(([url])=>url===world));
  assert.equal(await page.locator('.orchestra-vault,.orchestra-save').count(),0);
  access={developer:true,owner:true};
  rejectWorld=true;
  const refused=page.waitForResponse(response=>response.url()===origin+world&&response.status()===403);
  await button('Повторить').click();
  await refused;
  await button('Повторить').waitFor();
  assert.equal(await page.locator('.orchestra-assistant').count(),0);
  rejectWorld=false;
  await button('Повторить').click();
  await page.locator('.orchestra-facts li').first().waitFor();
  assert.equal(await page.locator('.orchestra-facts li').count(),22);
  assert.equal(await page.locator('.orchestra-facts li header span').count(),20);
  assert.equal(await page.locator('.orchestra-facts img').count(),0);
  const headings=new Set();
  for(const lang of ['ru','en','zh-CN','ko']){
    await page.evaluate(lang=>window.language(lang),lang);
    await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
    headings.add(await page.locator('h1').innerText());
    for(const theme of ['dark','light']){
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      for(const width of [390,768,1440]){
        await page.setViewportSize({width,height:800});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),lang+' '+theme+' '+width);
      }
    }
  }
  assert.equal(headings.size,4);
  await page.getByRole('searchbox').fill('NPC');
  assert.equal(await page.locator('.orchestra-facts li').count(),1);
  assert.equal(requests.filter(([url])=>url===world).length,2);
  assert(requests.filter(([url])=>url===world).every(([,method])=>method==='GET'));
  await page.evaluate(()=>window.language('ru'));
  await links();
  await save('Скачать запись .md','MysticEgo-Orchestra-World.md',facts[1].content,'```');
  await button('Разработка').click();
  await pin();
  await button('Память мира').click();
  await page.locator('.orchestra-facts li').first().waitFor();
  access={developer:true,owner:false};
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await editor.waitFor();
  assert.equal(await page.locator('.orchestra-facts,.orchestra-note,.assistant-dev-turn').count(),0);
  await pin();
  access={developer:false,owner:false};
  await editor.fill('Must stay on this page');
  page.once('dialog',dialog=>dialog.accept());
  await button(draftButton).click();
  await button('Повторить').waitFor();
  assert.equal(await page.locator('.orchestra-vault,.orchestra-save').count(),0);
  access={developer:true,owner:false};
  await button('Повторить').click();
  await editor.waitFor();
  access=null;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await button('Повторить').waitFor();
  assert.equal(await page.locator('.orchestra-assistant').count(),0);
  assert(!requests.some(([url])=>url.includes('/assistant/')||url.includes('obsidian')||url.includes('knowledge')));
  const privileged=requests.length;
  for(const mode of ['global','local','agent','audit']){
    await page.evaluate(mode=>window.mount('third'+mode,mode),mode);
    await page.locator('.assistant-main-chat').waitFor();
    assert.equal(await page.locator('.orchestra-assistant,.orchestra-note,.orchestra-facts,.assistant-dev-chat').count(),0);
  }
  assert(!requests.slice(privileged).some(([url])=>url.startsWith(path)||url.startsWith('/api/v1/world-ai/')));
  assert.deepEqual(downloads,['MysticEgo-Orchestra-Draft.md','MysticEgo-Orchestra-World.md']);
  assert.deepEqual(errors,[]);
  console.log('Orchestra memory: role and session isolation, explicit drafts, local .md copies, world context, 4 languages, 2 themes and 3 widths passed.');
}finally{await browser.close()}
