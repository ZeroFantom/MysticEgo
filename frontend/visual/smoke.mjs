import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const here=fileURLToPath(new URL('.',import.meta.url));
const output=resolve(process.env.VISUAL_OUTPUT||resolve(here,'artifacts'));
await mkdir(output,{recursive:true});
const roles=['orchestra','global','local','agent','audit'];
const sizes=[{width:390,height:844},{width:768,height:1024},{width:1440,height:900}];
const combinations=[['dark','simplified'],['dark','immersive'],['light','immersive'],['light','simplified']];
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.webm':'video/webm','.ico':'image/x-icon','.woff2':'font/woff2'};
async function serve(role){
  const root=resolve(here,'../apps',role,'dist');
  await stat(resolve(root,'index.html'));
  const server=createServer(async(req,res)=>{
    try{
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const filename=resolve(root,'.'+pathname);
      if(filename!==root&&!filename.startsWith(root+sep)){res.writeHead(403).end();return}
      let file=filename;
      if(!(await stat(file).catch(()=>null))?.isFile()){
        if(extname(pathname)){res.writeHead(404).end();return}
        file=resolve(root,'index.html');
      }
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(await readFile(file));
    }catch{res.writeHead(500).end()}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
  return {server,origin:'http://127.0.0.1:'+server.address().port};
}
const now=new Date().toISOString();
const avatar='/mystic-mark.png';
const profile={profile:{id:'visual-user',displayName:'Визуальный тест MysticEgo',bio:'Синтетический профиль для проверки интерфейса.',statusText:'Проверка отображения',avatarUrl:avatar,backgroundUrl:'',coverUrl:'',accent:'#b49bf7',discoverable:true},game:{id:'visual-user',nickname:'VisualUser',rank:'Странник',level:3,state:'active',created:now,immortal:false,ageHours:72},stats:[],personality:{version:'fixture',completed:false,axes:[]}};
const contact={id:'contact-1',status:'accepted',incoming:false,person:{id:'visual-peer',nickname:'VisualPeer',displayName:'Тестовый контакт',statusText:'В сети',avatarUrl:avatar},last:{text:'Сообщение для визуального теста',at:now,mine:false}};
const messages=[{id:'m1',sender:'visual-peer',recipient:'visual-user',text:'Сообщение для визуального теста',at:now},{id:'m2',sender:'visual-user',recipient:'visual-peer',text:'Ответ с длинной строкой: '+ 'MysticEgo'.repeat(12),at:now}];
const sample=(seconds,cpuPercent,hostCpuPercent)=>({at:new Date(Date.now()+seconds*1000).toISOString(),cpuPercent,hostCpuPercent,memoryBytes:450*1048576,managedBytes:200*1048576,memoryLimitBytes:1024*1048576,rxBytesPerSecond:102400,txBytesPerSecond:20480,diskFreeBytes:40*1073741824,diskTotalBytes:80*1073741824,uptimeSeconds:1200});
const topology=[{node:{id:'g1',kind:'global',name:'Тестовая организация Global',parentId:'root',ownerId:'other',mode:'native',enabled:true},people:12,sites:2,report:{seen:now,healthy:['global']}},{node:{id:'l1',kind:'local',name:'Тестовая площадка Local',parentId:'g1',mode:'native',enabled:true},people:4,sites:0},{node:{id:'a1',kind:'agent',name:'Рабочая станция Agent',parentId:'l1',mode:'native',enabled:false},people:0,sites:0}];
const siteId='5a134a24-b452-432a-9338-25088693ccf2';
const oldReport=new Date(Date.now()-3600000).toISOString();
const organization={globalId:'fixture-organization',organizationName:'Сеть клубов «Вектор»',canManageSites:true,sites:[
  {id:siteId,name:'Зал 1',enabled:true,registeredAgents:5,reportState:'current',lastReportAt:now,
    agentReports:{current:1,issue:1,stale:1,missing:1,disabled:1}},
  {id:'site-b',name:'Зал 10',enabled:true,registeredAgents:12,reportState:'current',lastReportAt:now,
    agentReports:{current:12,issue:0,stale:0,missing:0,disabled:0}},
  {id:'site-c',name:'Невский',enabled:true,registeredAgents:6,reportState:'stale',lastReportAt:oldReport,
    agentReports:{current:0,issue:0,stale:6,missing:0,disabled:0}},
  {id:'site-d',name:'Северный',enabled:false,registeredAgents:0,reportState:'disabled',lastReportAt:null,
    agentReports:{current:0,issue:0,stale:0,missing:0,disabled:0}}
]};
const token='fixture.'+Buffer.from(JSON.stringify({sub:'visual-user'})).toString('base64url')+'.fixture';
function apiResponse(path,origin){
  if(path==='/api/auth/login'||path==='/api/auth/refresh')return {accessToken:token,refreshToken:'fixture-only',user:{login:'visual-user'},expiresAt:new Date(Date.now()+3600000).toISOString()};
  const routes={
    '/api/auth/presentation':{language:'ru',font:'modern'},'/api/auth/sessions/current':{active:true},
    '/api/v1/collective/me':profile,'/api/v1/collective/notifications':[],'/api/v1/collective/shard/quests':[],
    '/api/v1/collective/contacts':[contact],'/api/v1/collective/messages/visual-peer':messages,
    '/api/v1/managed/organization/sites':organization,
    '/api/v1/managed/context':{rootId:'root',rootName:'Оркестр',orchestraUrl:origin,authUrl:origin,developer:false,owner:false,actor:'visual-user',lan:false},
    '/api/v1/public/desktop-downloads':Object.fromEntries(['audit','agent','local'].flatMap(app=>['windows','linux'].map(os=>[app+'-'+os,{tag:'v1.0.0-test',url:'https://github.com/ZeroFantom/MysticEgo/releases/download/test/'+app+(os==='windows'?'.exe':'.run'),format:os==='windows'?'exe':'run',fileName:app+(os==='windows'?'.exe':'.run')}]))),
    '/api/v1/managed/topology':topology,'/api/v1/managed/development-team':{owner:false},
    '/api/v1/managed/applications':[],'/api/v1/public/project-release':{latest:null},'/api/v1/guest/availability':{available:false},
    '/api/v1/orchestra/telemetry':{os:'Fixture Linux',processors:8,observabilityAvailable:false,samples:[sample(-65,20,40),sample(-60,32,46),sample(-55,12,null),sample(-25,72,55),sample(-20,55,60),sample(-15,34,48),sample(-10,64,55),sample(-5,40,42),sample(0,55,50)],links:[]},
    '/api/v1/overview':{node:'visual',kind:'agent',agentsOnline:2,nodes:3,records:4,at:now},
    '/api/v1/nodes':[],'/api/v1/agents':[],'/api/v1/diagnostics/links':[],'/api/v1/audit/page':{items:[]}
  };
  return routes[path];
}
async function isolate(page,origin){
  // Model the real account API: GET returns stored fields, POST merges a patch.
  const presentation={language:'ru',font:'modern'};
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin&&url.pathname==='/mystic-config.js')return route.fulfill({contentType:'text/javascript',body:'window.__MYSTIC_CONFIG__='+JSON.stringify({apiUrl:origin,authUrl:origin})});
    if(url.origin===origin&&url.pathname==='/api/auth/presentation'){
      if(route.request().method()==='POST')Object.assign(presentation,route.request().postDataJSON());
      return route.fulfill({json:presentation});
    }
    if(url.pathname.startsWith('/api/')){
      const value=apiResponse(url.pathname,origin);
      return route.fulfill({status:value===undefined?404:200,contentType:'application/json',body:JSON.stringify(value??{error:'Fixture endpoint not implemented'})});
    }
    if(url.origin!==origin)return route.abort();
    return route.continue();
  });
  return presentation;
}
const results=[];
async function check(page,label,fn){
  try{await fn();results.push({label,passed:true});console.log('PASS',label)}
  catch(error){results.push({label,passed:false,error:String(error)});console.error('FAIL',label,error);await page.screenshot({path:resolve(output,label+'-failure.png'),animations:'disabled',timeout:5000}).catch(()=>{})}
}
async function visible(locator){await locator.waitFor({state:'visible',timeout:8000})}
async function rootState(page,theme,style){await page.waitForFunction(([t,s])=>document.documentElement.dataset.theme===t&&document.documentElement.dataset.interface===s,[theme,style])}
async function switchAppearance(page,theme,style){
  const state=await page.locator('html').evaluate(el=>({theme:el.dataset.theme,style:el.dataset.interface}));
  if(state.theme!==theme)await page.locator('.appearance-quick > button').first().click();
  if(state.style!==style)await page.getByRole('button',{name:'Насыщенный стиль',exact:true}).click();
  await rootState(page,theme,style);
  const toggle=page.getByRole('button',{name:'Насыщенный стиль',exact:true});
  assert.equal(await toggle.getAttribute('aria-pressed'),String(style==='immersive'));
  const shape=await toggle.evaluate(el=>{const r=el.getBoundingClientRect(),c=getComputedStyle(el);return {width:r.width,height:r.height,radius:parseFloat(c.borderTopLeftRadius),raw:c.borderTopLeftRadius}});
  assert(Math.abs(shape.width-shape.height)<1,'style control must be square before rounding');
  assert(shape.raw.endsWith('%')?shape.radius>=50:shape.radius>=shape.width/2-1,'style control must be circular');
}
async function checkHeaderNotifications(page,header){
  const bell=page.locator(header+' .notification-float[data-placement=header] > .bell-button');
  await visible(bell);
  assert.equal(await bell.locator('..').evaluate(el=>getComputedStyle(el).position),'relative','notification control must not float over page inputs');
  await bell.click();
  const drawer=page.locator(header+' .notification-drawer.motion-disclosure');
  await visible(drawer);
  const bounds=await drawer.evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}});
  assert(bounds.left>=-1&&bounds.right<=bounds.width+1,'notification drawer exceeds viewport '+JSON.stringify(bounds));
  await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});
  assert.equal(await bell.getAttribute('aria-expanded'),'false');
}
async function checkArtwork(page,theme,style,selector,kind){
  const data=await page.evaluate(async({theme,style,selector,kind})=>{
    const root=getComputedStyle(document.documentElement);
    const url=raw=>{const match=raw.match(/url\(["']?([^"')]+)["']?\)/);return match?new URL(match[1],document.baseURI).href:null};
    const hero=url(root.getPropertyValue('--mystic-art')),entry=url(root.getPropertyValue('--mystic-entry-art')),header=url(root.getPropertyValue('--mystic-header-art')),sidebar=url(root.getPropertyValue('--mystic-sidebar-art')),overview=url(root.getPropertyValue('--mystic-overview-art')),profile=url(root.getPropertyValue('--mystic-profile-art'));
    const load=async src=>{if(!src)throw Error('Missing artwork URL');const img=new Image();img.src=src;await img.decode();return [img.naturalWidth,img.naturalHeight]};
    const element=document.querySelector(selector);
    if(!element)throw Error('Missing artwork surface '+selector);
    const css=getComputedStyle(element),active=url(css.backgroundImage),rect=element.getBoundingClientRect();
    const expected={hero,entry,header,sidebar,overview,profile}[kind];
    return {hero,entry,header,sidebar,overview,profile,active,expected,heroSize:await load(hero),entrySize:await load(entry),headerSize:await load(header),sidebarSize:await load(sidebar),overviewSize:await load(overview),profileSize:await load(profile),prefix:style+'-'+theme,fit:css.backgroundSize,position:css.backgroundPosition,ratio:rect.width/rect.height,background:root.getPropertyValue('--mystic-bg').trim(),surface:root.getPropertyValue('--mystic-surface').trim()};
  },{theme,style,selector,kind});
  assert.deepEqual(data.heroSize,[1916,821]);assert.deepEqual(data.entrySize,[1122,1402]);
  assert(data.hero.includes(data.prefix+'-hero')&&data.entry.includes(data.prefix+'-entry'),'Incorrect theme artwork');
  assert(data.header.includes(data.prefix+'-header')&&data.sidebar.includes(data.prefix+'-sidebar'),'Wrong narrow artwork');
  assert(data.headerSize[0]/data.headerSize[1]>8&&data.sidebarSize[0]/data.sidebarSize[1]<.25,'Incorrect narrow artwork proportions');
  assert.equal(data.active,data.expected,'Incorrect artwork for '+selector);
  assert.equal(new Set([data.hero,data.entry,data.header,data.sidebar,data.overview,data.profile]).size,6,'Artwork repeated across different surfaces');
  assert(data.overview.includes(data.prefix+'-overview'));
  assert.deepEqual(data.overviewSize,theme==='light'&&style==='immersive'?[1916,821]:[2172,724]);
  assert.deepEqual(data.profileSize,[1916,821]);
  if(kind==='header'||selector==='.dashboard-landscape'){
    // A color-only final background layer serializes as ", auto" in Chromium.
    const imageFit=data.fit.split(',')[0].trim();
    assert(['100%','100% auto'].includes(imageFit),'Image must span the entire width: '+data.fit);
  }
  if(selector==='.dashboard-landscape')assert(Math.abs(data.ratio-data.overviewSize[0]/data.overviewSize[1])<.06,'Overview image box must preserve native proportions: '+data.ratio);
  if(theme==='light'){assert.equal(data.background,'#eae7ef');assert.equal(data.surface,'#f4f1f6')}

}
async function checkSiteReports(page,origin,prefix){
  const sites='**/api/v1/managed/organization/sites';
  const stations=sites+'/*/stations';
  const calls=[];
  const inventory={platform:'linux',architecture:'x64',logicalProcessors:8,serviceVersion:'3.2.55'};
  const snapshots=['current','issue','stale','missing','disabled'].map((reportState,index)=>({
    id:'station-'+index,name:['PC1','PC10','PC2','PC14','PC15'][index],reportState,enabled:reportState!=='disabled',
    inventory:index===0?inventory:index===1?{...inventory,platform:'windows',serviceVersion:null}:{...inventory,serviceVersion:'9.9.9'},
    lastReportAt:index===2?oldReport:index<2?now:null
  }));
  let overview=organization,deny=false,wrongSite=false;
  await page.route(sites,route=>deny?route.fulfill({status:403,json:{}}):route.fulfill({json:overview}));
  await page.route(stations,route=>{
    calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({json:{siteId:wrongSite?'wrong':siteId,stations:snapshots}});
  });
  const card=name=>page.locator('.global-site-card').filter({has:page.getByText(name,{exact:true})});
  const show=page.getByRole('button',{name:'Показать станции'});
  const refresh=()=>page.locator('.dashboard-hero button').click();
  try {
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    const sitesSearch=page.getByRole('searchbox',{name:'Поиск по названию площадки'});
    await sitesSearch.fill(' зАЛ 1 ');
    assert.equal(await page.locator('.global-site-card').count(),2);
    const filter=page.getByRole('button',{name:/Требуют внимания/});
    await filter.click();
    assert.equal(await page.locator('.global-site-card').count(),1);
    await visible(card('Зал 1'));
    await filter.click();
    await sitesSearch.clear();
    await card('Северный').locator('summary').click();
    assert.equal(await page.locator('.global-site-inventory').count(),0);
    await card('Зал 1').locator('summary').click();
    assert.deepEqual(await card('Зал 1').locator('dd').allTextContents(),['1','1','1','1','1']);
    assert.deepEqual(calls,[]);
    await show.click();
    const pcs=page.getByRole('list',{name:'Станции Agent'});
    await visible(pcs);
    assert.deepEqual(calls,['/api/v1/managed/organization/sites/'+siteId+'/stations']);
    const station=name=>pcs.getByRole('listitem').filter({has:page.getByText(name,{exact:true})});
    assert.match(await station('PC1').innerText(),/3\.2\.55/);
    assert.match(await station('PC10').innerText(),/Версия службы —/);
    assert.doesNotMatch(await pcs.innerText(),/9\.9\.9/);
    const pcSearch=page.getByRole('searchbox',{name:'Поиск по имени станции'});
    const views=page.getByRole('group',{name:'Вид станций'});
    const hall=views.getByRole('button',{name:'Зал',exact:true});
    const list=views.getByRole('button',{name:'Список',exact:true});
    const attention=card('Зал 1').getByRole('button',{name:/Требуют внимания/});
    const names=()=>pcs.locator('li strong').allTextContents();
    assert.deepEqual(await names(),['PC1','PC2','PC10','PC14','PC15']);
    await pcSearch.fill(' PC1 ');
    assert.deepEqual(await names(),['PC1']);
    await hall.focus();
    await hall.press('Enter');
    assert.equal(await hall.getAttribute('aria-pressed'),'true');
    assert.equal(await list.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await names(),['PC1']);
    await attention.click();
    await visible(page.getByText('По этим условиям станций нет.'));
    await pcSearch.clear();
    assert.deepEqual(await names(),['PC2','PC10','PC14']);
    await pcSearch.fill('pc10');
    assert.deepEqual(await names(),['PC10']);
    await pcSearch.clear();
    await attention.click();
    assert.equal(await pcs.evaluate(el=>getComputedStyle(el).display),'grid');
    assert.match(await station('PC1').innerText(),/Linux/);
    assert.match(await station('PC10').innerText(),/Windows/);
    assert.doesNotMatch(await station('PC2').innerText(),/Linux|9\.9\.9/);
    assert.deepEqual(await pcs.locator('.global-site-state').allTextContents(),
      ['Свежий отчёт','Отчёт устарел','Нужна проверка','Нет отчёта','Отключена']);
    assert.equal(await pcs.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await noHorizontalOverflow(page);
    await capture(page,prefix+'-site-hall');
    await list.click();
    assert.equal(await list.getAttribute('aria-pressed'),'true');
    assert.match(await station('PC1').innerText(),/Логических процессоров 8/);
    assert.equal(calls.length,1);
    await noHorizontalOverflow(page);
    await capture(page,prefix+'-site-inventory');
    await page.getByRole('button',{name:'Скрыть станции'}).click();
    snapshots[2].name='PC1';
    await show.click();
    await pcSearch.fill('pc1');
    assert.deepEqual(await names(),['PC1','PC1']);
    await card('Зал 1').locator('summary').click();
    await pcs.waitFor({state:'detached'});
    wrongSite=true;
    await card('Зал 1').locator('summary').click();
    await show.click();
    await visible(page.getByText(/Инвентарь недоступен/));
    assert.equal(await pcs.count(),0);

    overview={...organization,canManageSites:false};
    await refresh();
    await card('Зал 1').locator('summary').click();
    await visible(card('Зал 1').locator('dl'));
    assert.equal(await page.locator('.global-site-inventory').count(),0);
    assert.equal(calls.length,3);
    overview={organizationName:'Старый Global',sites:[{id:siteId,name:'Старая площадка',enabled:true,registeredAgents:3,lastReportAt:null}]};
    await refresh();
    await card('Старая площадка').locator('summary').click();
    await visible(page.getByText('Статус неизвестен',{exact:true}));
    await visible(page.getByText('Сводка по отчётам Agent недоступна.'));
    assert.equal(await page.locator('.global-site-bar').count(),0);
    deny=true;
    await refresh();
    await visible(page.getByText(/Площадки недоступны/));
    assert.equal(await page.locator('.global-site-card').count(),0);
    assert.doesNotMatch(await page.locator('.dashboard-hero').innerText(),/Старый Global/);
  } finally {
    await page.unroute(sites);
    await page.unroute(stations);
  }
}
async function capture(page,label){
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:resolve(output,label+'.png'),animations:'disabled',fullPage:true,timeout:15000});
}
async function noHorizontalOverflow(page){
  const layout=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert(layout.scroll<=layout.width+2,'horizontal document overflow: '+JSON.stringify(layout));
}
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
try{
  for(const role of roles){
    const {server,origin}=await serve(role);
    try{
      // Simulate slow startup: JavaScript is enabled but bundles have not loaded.
      // The crawler description must never become visible in an ordinary browser.
      const cold=await browser.newContext({viewport:{width:768,height:800}});
      try{
        const page=await cold.newPage();
        await page.route('**/*.js',route=>route.abort());
        await check(page,role+'-cold-start-no-social-flash',async()=>{
          await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
          await visible(page.locator('.mystic-entry-boot'));
          assert.equal(await page.locator('#root h1').count(),0);
          assert.equal(await page.locator('meta[property="og:title"]').count(),1);
          assert.equal(await page.locator('meta[property="og:description"]').count(),1);
          assert.equal(await page.locator('meta[property="og:image"]').count(),1);
        });
      }finally{await cold.close()}
      if(role==='orchestra'){
        const guest=await browser.newContext({viewport:{width:390,height:800},locale:'ru-RU',reducedMotion:'reduce'});
        try{
          await guest.addInitScript(()=>{
            const key='mysticego.guest.presentation';
            if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({language:'ru',font:'modern'}));
          });
          const page=await guest.newPage();
          page.setDefaultTimeout(8000);
          await isolate(page,origin);
          await check(page,'orchestra-public-links-and-reload-signed-out',async()=>{
            const destinations=[['game','Ether and Chaos'],['finance','На что нужны средства'],['investors','Инвесторам и партнёрам']];
            for(const source of ['studio','developer']){
              for(const [route,title] of destinations){
                await page.goto(origin+'/'+source,{waitUntil:'domcontentloaded'});
                const menu=page.locator('.mystic-public-navigation');
                if(source==='studio'&&route==='game')
                  await page.getByRole('dialog',{name:'Настройки приватности'}).getByRole('button',{name:'Только необходимые'}).click();
                await menu.locator('.public-nav-toggle').click();
                await menu.locator(`nav a[href="/${route}"]`).click();
                assert.equal(new URL(page.url()).pathname,'/'+route);
                const heading=page.getByRole('heading',{name:title,level:1,exact:true});
                await visible(heading);
                if(source==='studio'){
                  const response=await page.reload({waitUntil:'domcontentloaded'});
                  assert.equal(response.status(),200);
                  await visible(heading);
                  assert.equal(await page.locator('.auth-form-card').count(),0);
                }
              }
            }
            await page.goto(origin+'/game//',{waitUntil:'domcontentloaded'});
            await visible(page.getByRole('heading',{name:'Ether and Chaos',level:1,exact:true}));
          });
          await check(page,'orchestra-public-locales-at-320px',async()=>{
            await page.setViewportSize({width:320,height:780});
            const locales=[
              ['en','MysticEgo Studio','Server and desktop applications','MysticEgo License','MysticEgo Apps','Installation guide','Installation'],
              ['zh-CN','MysticEgo 工作室','服务端和桌面应用','MysticEgo 许可证','MysticEgo 应用','安装指南','安装'],
              ['ko','MysticEgo 스튜디오','서버 및 데스크톱 애플리케이션','MysticEgo 라이선스','MysticEgo 앱','설치 안내','설치'],
              ['ru','Студия MysticEgo','Серверные и настольные приложения','Лицензия MysticEgo','Приложения MysticEgo','Как установить','Установка'],
            ];
            for(const [language,studioTitle,developerText,licenseTitle,downloadsTitle,guide,installation] of locales){
              await page.goto(origin+'/studio',{waitUntil:'domcontentloaded'});
              const selector=page.locator('.public-preferences .mystic-language-menu');
              await selector.locator('summary').click();
              const options=await selector.locator('.mystic-language-options').boundingBox();
              assert(options.x>=0&&options.x+options.width<=320);
              await selector.locator(`button[lang="${language}"]`).click();
              await page.waitForFunction(([locale,title])=>document.documentElement.lang===locale&&document.title===title,[language,studioTitle]);
              for(const [route,title] of [['studio',studioTitle],['developer',null],['license',licenseTitle],['desktop-downloads',downloadsTitle]]){
                if(route!=='studio')await page.goto(origin+'/'+route,{waitUntil:'domcontentloaded'});
                const main=page.locator('#root main');
                await visible(main.getByRole('heading',{level:1}));
                await page.waitForFunction(locale=>document.documentElement.lang===locale,language);
                if(title)await page.waitForFunction(expected=>document.title===expected,title);
                if(route==='developer')await visible(main.getByText(developerText,{exact:false}));
                if(route==='license'){
                  assert.equal(await main.locator('.license-document').getAttribute('lang'),'en');
                  await visible(main.locator('.license-toc a[href="#copyright-license"][lang="en"]'));
                }
                if(language!=='ru')assert.doesNotMatch(await main.innerText(),/\p{Script=Cyrillic}/u,language+' '+route);
                await noHorizontalOverflow(page);
              }
              const button=page.locator('[data-product="audit"]').getByRole('button',{name:guide,exact:true});
              await button.click();
              const dialog=page.getByRole('dialog',{name:installation+' · AuditDesktop'});
              await visible(dialog);
              assert(await dialog.getByText('bash ./MysticEgo-AuditDesktop-linux-x64.run',{exact:true}).isVisible());
              if(language!=='ru')assert.doesNotMatch(await dialog.innerText(),/\p{Script=Cyrillic}/u);
              const bounds=await dialog.boundingBox();
              assert(bounds.x>=0&&bounds.x+bounds.width<=320);
              await page.keyboard.press('Escape');
              await dialog.waitFor({state:'hidden'});
              assert(await button.evaluate(node=>document.activeElement===node));
            }
          });
        }finally{await guest.close()}
      }
async function assertModalCentered(locator,viewport){
  await visible(locator);
  const bounds=await locator.boundingBox();
  assert.ok(bounds&&Math.abs(bounds.x+bounds.width/2-viewport.width/2)<3&&Math.abs(bounds.y+bounds.height/2-viewport.height/2)<3,'modal must be centered: '+JSON.stringify(bounds));
  assert.ok(bounds.x>=-1&&bounds.y>=-1&&bounds.x+bounds.width<=viewport.width+1&&bounds.y+bounds.height<=viewport.height+1,'modal exceeds viewport');
}
      for(const viewport of sizes){
        const context=await browser.newContext({viewport,locale:'ru-RU',timezoneId:'UTC',colorScheme:'dark',reducedMotion:'reduce'});
        await context.addInitScript(()=>{localStorage.setItem('mysticego.guest.presentation',JSON.stringify({language:'ru',font:'modern'}));Object.defineProperty(navigator,'userAgentData',{configurable:true,value:{brands:[{brand:'Google Chrome',version:'140'}]}})});
        const page=await context.newPage();page.setDefaultTimeout(8000);
        const errors=[];page.on('pageerror',e=>errors.push(String(e)));
        const prefix=role+'-'+viewport.width;
        try{
          const serverAppearance=await isolate(page,origin);
          await page.goto(origin+'/settings',{waitUntil:'domcontentloaded'});
          await visible(page.locator('.auth-form-card'));
          const privacy=page.getByRole('dialog',{name:'Настройки приватности'});
          await assertModalCentered(privacy,viewport);
          await privacy.getByRole('button',{name:'Только необходимые'}).click();
          const highlights=page.getByRole('dialog',{name:'Что нового'});
          await visible(highlights);
          assert.match(await highlights.innerText(),/v[0-9]/);
          const bounds=await highlights.boundingBox();
          assert.ok(bounds&&Math.abs(bounds.x+bounds.width/2-viewport.width/2)<3&&Math.abs(bounds.y+bounds.height/2-viewport.height/2)<3,'release dialog must be centered');
          await highlights.getByRole('button',{name:'Ознакомился'}).click();
          await highlights.waitFor({state:'hidden'});
          await page.reload({waitUntil:'domcontentloaded'});
          await visible(page.locator('.auth-form-card'));
          await privacy.waitFor({state:'hidden'});
          await highlights.waitFor({state:'hidden'});
          for(const [theme,style] of combinations)await check(page,prefix+'-login-'+theme+'-'+style,async()=>{
            await switchAppearance(page,theme,style);await checkArtwork(page,theme,style,'.auth-visual',viewport.width<=780?'hero':'entry');
            const typography=await page.locator('.auth-visual :is(.auth-brand,.auth-role)').evaluateAll(items=>items.map(el=>{const c=getComputedStyle(el);return {bg:c.backgroundColor,border:c.borderTopWidth,padding:c.paddingTop,color:c.color}}));
            assert.equal(typography.length,2);
            for(const item of typography){assert.equal(item.bg,'rgba(0, 0, 0, 0)');assert.equal(item.border,'0px');assert.equal(item.padding,'0px');assert.equal(item.color,'rgb(255, 249, 255)')}
            await noHorizontalOverflow(page);await capture(page,prefix+'-login-'+theme+'-'+style);
          });
          await check(page,prefix+'-login-notifications',async()=>{
            await checkHeaderNotifications(page,'.auth-top-actions');
            const reveal=page.getByRole('button',{name:'Показать пароль',exact:true});
            await reveal.click();assert.equal(await page.locator('#auth-password').getAttribute('type'),'text');
            await page.getByRole('button',{name:'Скрыть пароль',exact:true}).click();
            assert.equal(await page.locator('#auth-password').getAttribute('type'),'password');
          });
          if(role==='orchestra'&&viewport.width===390)await check(page,prefix+'-panel-choice-grid',async()=>{
            try {
              for(const width of [320,360,480]){
                await page.setViewportSize({width,height:700});
                const cards=await page.locator('.panel-login-picker .panel-login-card').evaluateAll(items=>
                  items.map(item=>{const box=item.getBoundingClientRect();return {top:Math.round(box.top),left:box.left,right:box.right};}));
                assert.equal(cards.length,4);
                assert.deepEqual(cards.map(card=>card.top),[cards[0].top,cards[0].top,cards[2].top,cards[2].top]);
                assert(cards.every(card=>card.left>=0&&card.right<=width));
              }
            } finally {await page.setViewportSize(viewport)}
          });
          if(role==='orchestra'&&viewport.width===390)await check(page,prefix+'-agent-entry-layout',async()=>{
            try {
              for(const size of [{width:942,height:784},{width:390,height:700},{width:320,height:568}]){
                await page.setViewportSize(size);
                await page.goto(origin+'/agent-desktop',{waitUntil:'domcontentloaded'});
                const card=page.locator('.agent-entry-card');
                await visible(card);
                assert.equal(await card.locator('.appearance-quick').count(),1);
                for(const [theme,style] of combinations){
                  await switchAppearance(page,theme,style);
                  const geometry=await card.evaluate(el=>{
                    const rect=el.getBoundingClientRect(),main=el.closest('main').getBoundingClientRect();
                    const toolbar=el.querySelector('.appearance-quick').getBoundingClientRect();
                    const heading=el.querySelector('h1').getBoundingClientRect();
                    return {inside:toolbar.left>=rect.left-1&&toolbar.right<=rect.right+1&&toolbar.top>=rect.top-1&&toolbar.bottom<=rect.bottom+1,
                      beforeHeading:toolbar.bottom<=heading.top+1,
                      centered:Math.abs((rect.left+rect.right-main.left-main.right)/2)<3&&Math.abs((rect.top+rect.bottom-main.top-main.bottom)/2)<3};
                  });
                  assert(geometry.inside&&geometry.beforeHeading&&geometry.centered,'Agent entry geometry '+JSON.stringify(geometry));
                  await noHorizontalOverflow(page);
                  await capture(page,prefix+'-agent-entry-'+size.width+'-'+theme+'-'+style);
                }
              }
            } finally {
              await page.setViewportSize(viewport);
              await page.goto(origin+'/settings',{waitUntil:'domcontentloaded'});
              await visible(page.locator('.auth-form-card'));
            }
          });
          await check(page,prefix+'-authenticated',async()=>{
            await page.locator('#auth-login').fill('visual-user');await page.locator('#auth-password').fill('fixture-password');
            await page.locator('.auth-submit').click();await visible(page.locator('.mystic-workspace'));
            await visible(page.locator('.appearance-style-options'));
          });
          if(await page.locator('.appearance-style-options').isVisible()){
            await check(page,prefix+'-privacy-and-language',async()=>{
              const headerLanguage=page.locator('.top-actions .presentation-compact .mystic-language-menu');
              const selector=page.locator('.presentation-settings-language .mystic-language-menu');
              for(const [lang,heading,label] of [['en','Settings','English'],['zh-CN','设置','简体中文'],['ko','설정','한국어'],['ru','Настройки','Русский']]){
                const trigger=headerLanguage.locator('summary');
                await trigger.click();
                const menu=headerLanguage.locator('.mystic-language-options');
                await visible(menu);
                const options=menu.locator('button[lang]');
                assert.equal(await options.count(),4);
                const bounds=await menu.evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}});
                assert(bounds.left>=-1&&bounds.right<=bounds.width+1,'Language menu exceeds viewport '+JSON.stringify(bounds));
                await menu.locator('button[lang="'+lang+'"]').click();
                await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
                await visible(page.getByRole('heading',{name:heading,exact:true}));
                await menu.waitFor({state:'hidden'});
                assert.equal(await headerLanguage.locator('button[aria-pressed=true]').getAttribute('lang'),lang);
                assert.equal(await selector.locator('button[aria-pressed=true]').getAttribute('lang'),lang);
                assert.match(await trigger.innerText(),new RegExp(label));
                assert.match(await selector.locator('summary').innerText(),new RegExp(label));
                const geometry=await trigger.evaluate(el=>{const r=el.getBoundingClientRect(),g=el.closest('.appearance-quick').getBoundingClientRect();return {aligned:Math.abs((r.top+r.bottom-g.top-g.bottom)/2)<3,within:r.left>=g.left-1&&r.right<=g.right+1}});
                assert(geometry.aligned&&geometry.within,JSON.stringify(geometry));
                await noHorizontalOverflow(page);
              }
              // Keyboard access must not depend on a native select or hidden option.
              await headerLanguage.locator('summary').focus();
              await page.keyboard.press('Enter');
              await visible(headerLanguage.locator('.mystic-language-options'));
              await page.keyboard.press('Escape');
              await headerLanguage.locator('.mystic-language-options').waitFor({state:'hidden'});
              assert.equal(await page.locator('.sidebar .browser-privacy-link').count(),1);
              assert.equal(await page.locator('.sidebar .browser-privacy-link').evaluate(el=>getComputedStyle(el).position),'static');
              if(viewport.width<=850)await page.getByRole('button',{name:'Открыть меню'}).click();
              await page.locator('.sidebar .browser-privacy-link').click();
              await visible(privacy);
              await privacy.getByRole('button',{name:'Отмена',exact:true}).click();
              await privacy.waitFor({state:'hidden'});
              if(viewport.width<=850&&await page.getByRole('button',{name:'Закрыть меню'}).isVisible())await page.getByRole('button',{name:'Закрыть меню'}).click();
            });
            for(const [theme,style] of combinations)await check(page,prefix+'-settings-'+theme+'-'+style,async()=>{
              await switchAppearance(page,theme,style);
              const previews=await page.locator('.appearance-art-preview').evaluateAll(items=>items.map(el=>{const r=el.getBoundingClientRect(),c=getComputedStyle(el);return {ratio:r.width/r.height,fit:c.backgroundSize,repeat:c.backgroundRepeat}}));
              assert.equal(previews.length,2);for(const preview of previews){assert(Math.abs(preview.ratio-21/9)<.08);assert.equal(preview.fit,'contain');assert.equal(preview.repeat,'no-repeat')}
              await noHorizontalOverflow(page);await capture(page,prefix+'-settings-'+theme+'-'+style);
            });
            if(viewport.width<=850)await check(page,prefix+'-drawer',async()=>{
              const trigger=page.getByRole('button',{name:'Открыть меню'});await trigger.click();
              await visible(page.getByRole('dialog',{name:'Навигация MysticEgo'}));
              assert(await page.locator('.main').evaluate(el=>el.inert));
              await page.keyboard.press('Escape');
              await page.waitForFunction(()=>document.querySelector('.main')?.inert===false);
              assert.equal(await trigger.getAttribute('aria-expanded'),'false');
            });
            if(viewport.width===390)await check(page,prefix+'-navigation-groups',async()=>{
              const menu=page.getByRole('button',{name:'Открыть меню'});
              await menu.click();
              const workspace=page.locator('nav[data-interface-nav]');
              const work=workspace.getByRole('button',{name:'Рабочая область',exact:true});
              const system=workspace.getByRole('button',{name:'Система',exact:true});
              assert.equal(await system.getAttribute('aria-expanded'),'true');
              assert.equal(await work.getAttribute('aria-expanded'),'false');
              await work.click();
              assert.equal(await system.getAttribute('aria-expanded'),'false');
              await visible(workspace.getByRole('link',{name:role==='audit'?'Главная':'Обзор',exact:true}));
              await work.press('Enter');
              assert.equal(await work.getAttribute('aria-expanded'),'false');
              await page.keyboard.press('Escape');
              await page.waitForFunction(()=>!document.querySelector('.main')?.inert);
            });
            await check(page,prefix+'-appearance-persistence',async()=>{
              // Explicitly exercise both settings before asserting persistence; prior visual checks must not be prerequisites.
              await switchAppearance(page,'dark','immersive');
              await switchAppearance(page,'light','simplified');
              // Observe the server patch, not only the optimistic browser state.
              for(let n=0;n<50&&(serverAppearance.theme!=='light'||serverAppearance.interfaceStyle!=='simplified');n++)await page.waitForTimeout(100);
              assert.equal(serverAppearance.theme,'light');
              assert.equal(serverAppearance.interfaceStyle,'simplified');
              await page.reload({waitUntil:'domcontentloaded'});
              await visible(page.locator('.appearance-style-options'));
              await rootState(page,'light','simplified');
              // Empty/partial server responses must not erase the per-account local cache.
              delete serverAppearance.theme;delete serverAppearance.interfaceStyle;
              // A second reload must retain the same saved account settings.
              await page.reload({waitUntil:'domcontentloaded'});
              await visible(page.locator('.appearance-style-options'));
              await rootState(page,'light','simplified');
            });
            if(role==='orchestra'&&viewport.width===1440)await check(page,prefix+'-motion-preferences',async()=>{
              await page.emulateMedia({reducedMotion:'no-preference'});
              const select=page.getByLabel('Анимации',{exact:true});
              await select.selectOption('off');
              await page.waitForFunction(()=>document.documentElement.dataset.uiMotion==='off');
              const duration=await page.locator('.account-trigger').evaluate(el=>getComputedStyle(el).transitionDuration);
              assert(duration.split(',').every(v=>parseFloat(v)===0),'off must disable control transitions');
              await select.selectOption('normal');
              await page.waitForFunction(()=>document.documentElement.dataset.uiMotion==='normal');
              const themeButton=page.locator('.appearance-quick > button').first();
              const theme=await themeButton.evaluate(button=>{button.click();return document.documentElement.dataset.theme});
              assert.equal(theme,'dark','settings must apply during the click');
              await page.emulateMedia({reducedMotion:'reduce'});
              await themeButton.click();
              await rootState(page,'light','simplified');

            });
            if(viewport.width===390)await check(page,prefix+'-narrow-toolbar',async()=>{
              try {
                for(const width of [320,360]){
                  await page.setViewportSize({width,height:700});
                  const controls=page.locator('.orchestral-topbar').locator('button:visible,select:visible');
                  assert(await controls.count()>0,'missing toolbar controls');
                  const clipped=await controls.evaluateAll(items=>items.filter(item=>{
                    const box=item.getBoundingClientRect();
                    return box.left < -1 || box.right > document.documentElement.clientWidth + 1;
                  }).map(item=>item.getAttribute('aria-label')||item.textContent));
                  assert.deepEqual(clipped,[],'header controls outside '+width+'px');
                  await checkHeaderNotifications(page,'.top-actions');
                }
              } finally {await page.setViewportSize(viewport)}
            });
            await check(page,prefix+'-workspace-notifications',async()=>{
              await checkHeaderNotifications(page,'.top-actions');
            });
            await check(page,prefix+'-account',async()=>{
              const trigger=page.locator('.account-trigger');await trigger.click();await visible(page.locator('.account-popover'));
              await page.keyboard.press('Escape');await page.locator('.account-popover').waitFor({state:'hidden'});
              assert.equal(await trigger.getAttribute('aria-expanded'),'false');
            });
            await check(page,prefix+'-overview',async()=>{
              await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
              await visible(page.locator('.dashboard-hero'));
              if(role==='audit'){await visible(page.getByRole('link',{name:'Открыть игровой профиль',exact:true}));await visible(page.getByRole('link',{name:'Открыть коллектив',exact:true}));await visible(page.getByRole('link',{name:'Открыть VRM Studio',exact:true}));}
              const sites=role==='global'&&apiResponse('/api/v1/managed/organization/sites',origin);
              if(sites) {
                await visible(page.getByRole('heading',{name:sites.organizationName}));
                await visible(page.getByText(sites.sites[0].name,{exact:true}));
                await visible(page.getByText('Отчёт устарел',{exact:true}));
                const lastReport=sites.sites.find(site=>site.reportState==='stale').lastReportAt;
                assert.equal(await page.locator('.global-site-card time').last().getAttribute('datetime'),lastReport);
              } else if(['orchestra','global','local'].includes(role)){
                const tree=page.locator('.dashboard-network .topology-preview');
                await visible(tree.getByRole('link').first());
                assert(await tree.evaluate(el=>el.clientWidth+1>=el.scrollWidth &&
                  [...el.querySelectorAll('a')].every(a=>a.clientWidth+1>=a.scrollWidth && a.clientHeight>=44)
                ),'A topology link exceeds its panel');
                assert.match(await tree.getByRole('link').first().getAttribute('href'),/nodes\?node=/);
                assert(!/Global\s*Global|Local\s*Local|Agent\s*Agent/.test(await tree.innerText()),'Avoid repeated role names');
                assert(!(await tree.locator('[href*="audit"]').count()),'No personal Audit shortcut in the organization tree');
              }
              if(role==='orchestra')await visible(page.locator('.dashboard-monitor-grid .chart-gap-bridge').first());
              for(const [theme,style] of combinations){
                await switchAppearance(page,theme,style);
                await noHorizontalOverflow(page);
                await checkArtwork(page,theme,style,'.dashboard-landscape','overview');
                await checkArtwork(page,theme,style,'.orchestral-topbar','header');
                await checkArtwork(page,theme,style,'.sidebar','sidebar');
                await capture(page,prefix+'-overview-'+theme+'-'+style);
              }
            });
            if(role==='global')await check(page,prefix+'-site-reports',()=>checkSiteReports(page,origin,prefix));
            if(role==='orchestra')for(const [route,selector] of [['profile','.profile-hero'],['nodes','.network-card'],['diagnostics','.chart-line'],['collective','.chat-thread']])await check(page,prefix+'-'+route,async()=>{
              await page.goto(origin+'/'+route,{waitUntil:'domcontentloaded'});await visible(page.locator(selector).first());
              if(route==='profile'){
                for(const [theme,style] of combinations){
                  await switchAppearance(page,theme,style);
                  await checkArtwork(page,theme,style,'.profile-hero','profile');
                  await noHorizontalOverflow(page);
                  await capture(page,prefix+'-profile-'+theme+'-'+style);
                }
                await page.getByRole('button',{name:'Оформление',exact:true}).click();await assertModalCentered(page.getByRole('dialog',{name:'Оформление профиля'}),viewport);await capture(page,prefix+'-profile-dialog');await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'Оформление профиля'}).waitFor({state:'hidden'})}
              if(route==='diagnostics'){await visible(page.locator('.chart-gap-bridge').first());assert.equal(await page.locator('.chart-line').first().getAttribute('class'),'chart-line')}
              if(route==='collective'){await page.locator('.chat-thread').first().click();await visible(page.getByRole('textbox',{name:'Сообщение',exact:true}));await visible(page.locator('.chat-message').first());await page.getByRole('button',{name:'Эмодзи'}).click();await visible(page.locator('.emoji-menu'));await page.keyboard.press('Escape');await page.locator('.emoji-menu').waitFor({state:'hidden'})}
              await capture(page,prefix+'-'+route);
            });
          }
          if(role==='orchestra'&&viewport.width===390)await check(page,prefix+'-ether-art-controls',async()=>{
            const profilePath='**/api/v1/collective/me',messagePath='**/api/v1/collective/messages/visual-peer';
            const stickerPath='**/api/v1/collective/stickers';
            const portrait='/assets/ether-portrait-v1-cartographer.webp';
            const catId='41b0751a-603d-4dd1-9b66-bbf63746580e';
            const chibiId='e6736415-03d7-46ba-9fda-0cde1555df67';
            let avatarUrl=profile.profile.avatarUrl;
            const sent=[];
            await page.route(profilePath,async request=>{
              if(request.request().method()==='PUT')avatarUrl=request.request().postDataJSON().avatarUrl;
              await request.fulfill({json:{...profile,profile:{...profile.profile,avatarUrl}}});
            });
            await page.route(messagePath,async request=>{
              if(request.request().method()==='POST'){
                const {text='',stickerId}=request.request().postDataJSON();
                const entry={id:'stock-sticker-'+sent.length,sender:'visual-user',recipient:'visual-peer',
                  text,at:now,stickerId};
                if(stickerId)sent.push(entry);
                await request.fulfill({json:entry});
              }else await request.fulfill({json:[...messages,...sent]});
            });
            await page.route(stickerPath,request=>request.fulfill({json:[]}));
            try{
              await page.goto(origin+'/profile',{waitUntil:'domcontentloaded'});
              await page.getByRole('button',{name:'Оформление',exact:true}).click();
              const dialog=page.getByRole('dialog',{name:'Оформление профиля'});
              const option=dialog.getByRole('button',{name:'Картограф',exact:true});
              await option.click();
              assert.equal(await option.getAttribute('aria-pressed'),'true');
              assert.equal(new URL(await dialog.locator('.profile-edit-preview img').getAttribute('src'),origin).pathname,portrait);
              await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();
              await dialog.waitFor({state:'hidden'});
              assert.equal(avatarUrl,portrait,'profile must persist the stable asset path');
              await visible(page.locator('.profile-hero img[src="'+portrait+'"]'));
              await page.reload({waitUntil:'domcontentloaded'});
              await visible(page.locator('.profile-hero img[src="'+portrait+'"]'));
              await noHorizontalOverflow(page);

              await page.goto(origin+'/collective',{waitUntil:'domcontentloaded'});
              await page.locator('.chat-thread').first().click();
              const composer=page.getByRole('textbox',{name:'Сообщение',exact:true});
              await composer.fill('Текст сохранённого черновика');
              await page.reload({waitUntil:'domcontentloaded'});
              await visible(page.locator('.chat-thread').getByText('Черновик',{exact:true}));
              await page.locator('.chat-thread').first().click();
              assert.equal(await composer.inputValue(),'Текст сохранённого черновика');
              await page.getByRole('button',{name:'Отправить',exact:true}).click();
              await composer.evaluate(async element=>{
                const deadline=Date.now()+5000;
                while(element.value && Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
              });
              assert.equal(await composer.inputValue(),'');
              await page.reload({waitUntil:'domcontentloaded'});
              await page.locator('.chat-thread').first().click();
              assert.equal(await composer.inputValue(),'');
              const stickerButton=page.getByRole('button',{name:'Стикеры',exact:true});
              await stickerButton.click();
              const picker=page.locator('.sticker-picker');
              await visible(picker);
              const grid=picker.locator('.ether-sticker-grid');
              assert.equal(await grid.getByRole('button').count(),18);
              await picker.getByRole('button',{name:'Мои стикеры',exact:true}).click();
              await visible(picker.getByText('Создать стикер',{exact:true}));
              await picker.getByRole('button',{name:'Коты эфира',exact:true}).click();
              await grid.getByRole('button',{name:'Думаю',exact:true}).click();
              await visible(page.locator('.chat-message').getByRole('img',{name:'Думаю',exact:true}));

              await stickerButton.click();
              const chibiTab=picker.getByRole('button',{name:'Чиби эфира',exact:true});
              await chibiTab.click();
              assert.equal(await chibiTab.getAttribute('aria-pressed'),'true');
              assert.equal(await grid.getByRole('button').count(),18);
              assert.ok(await grid.evaluate(el=>el.scrollHeight>el.clientHeight),'the mobile sticker grid must scroll');
              const last=grid.getByRole('button',{name:'Отлично!',exact:true});
              await last.scrollIntoViewIfNeeded();
              await last.locator('img').evaluate(img=>img.decode());
              await noHorizontalOverflow(page);
              await last.click();
              await visible(page.locator('.chat-message').getByRole('img',{name:'Отлично!',exact:true}));
              await stickerButton.click();
              await picker.getByRole('button',{name:'Ритм эфира',exact:true}).click();
              assert.equal(await grid.getByRole('button').count(),4);
              assert.equal(await grid.locator('svg.ether-motion').count(),4);
              const dance=grid.getByRole('button',{name:'Танцуем!',exact:true});
              assert.ok(await picker.locator('.sticker-pack-menu').evaluate(menu=>menu.offsetHeight<144),
                'pack tabs should not inherit the circular send button shape');
              const gesture=el=>getComputedStyle(el.querySelector('.em-body')).animationName;
              assert.equal(await dance.evaluate(gesture),'none','honour reduced motion');
              try{
                await page.emulateMedia({reducedMotion:'no-preference'});
                await page.waitForFunction(()=>getComputedStyle(document.querySelector('.ether-motion.em-dance .em-body'))
                  .animationName==='ether-bop');
                await noHorizontalOverflow(page);
                await dance.click();
                const delivered=page.locator('.chat-message').getByRole('img',{name:'Танцуем!',exact:true});
                await visible(delivered);
                assert.equal(await delivered.evaluate(gesture),'ether-bop','animate delivered stickers');
              }finally{await page.emulateMedia({reducedMotion:'reduce'});}
              assert.deepEqual(sent.map(item=>item.stickerId),[catId,chibiId,'71e428af-1858-4644-8c0c-228ef977ac36']);
              await noHorizontalOverflow(page);
            }finally{
              await page.unroute(profilePath);await page.unroute(messagePath);await page.unroute(stickerPath);
            }
          });
          if(role==='orchestra')await check(page,prefix+'-visible-interface-mcp',async()=>{
            await page.goto(origin+'/nodes');await visible(page.locator('.mystic-workspace'));
            if(viewport.width>850){
              const work=page.locator('nav[data-interface-nav]').getByRole('button',{name:'Рабочая область',exact:true});
              await work.click();
              assert.equal(await work.getAttribute('aria-expanded'),'false');
            }
            const id='12345678-1234-1234-1234-123456789abc',actionId='87654321-4321-4321-4321-cba987654321';
            let observed=false,revoked=false;
            const root='**/api/v1/interface-control/sessions';
            await page.route(root,async r=>{
              const frame=r.request().postDataJSON();
              assert.ok(frame.targets.some(t=>t.path==='/settings'));
              await r.fulfill({json:{id,expiresAt:new Date(Date.now()+600000).toISOString()}});
            });
            await page.route(root+'/'+id+'/poll',async r=>{
              const data=r.request().postDataJSON();
              if(data.result?.id===actionId){observed=data.result.state==='done'&&data.frame.path==='/settings';}
              await r.fulfill({json:{id,expiresAt:new Date(Date.now()+600000).toISOString(),pending:observed?null:{id:actionId,path:'/settings',expiresAt:new Date(Date.now()+10000).toISOString()}}});
            });
            await page.route(root+'/'+id,async r=>{revoked=r.request().method()==='DELETE';await r.fulfill({json:{closed:true}});});
            const mcpToggle=page.locator('.interface-control-toggle');
            assert.equal(await mcpToggle.getAttribute('aria-pressed'),'false');
            assert.equal((await mcpToggle.textContent()).trim(),'','MCP toolbar must remain icon-only');
            assert.ok(await mcpToggle.getAttribute('title'),'Inactive MCP needs a tooltip');
            page.once('dialog',dialog=>dialog.accept());
            await page.getByRole('button',{name:'Управление MCP',exact:true}).click();
            await page.waitForURL(url=>url.pathname==='/settings');
            await page.waitForFunction(()=>!!document.querySelector('.interface-control[data-enabled="true"]'));
            for(let n=0;n<30&&!observed;n++)await page.waitForTimeout(100);
            assert.ok(observed,'Visible link click must report the observed route');
            assert.equal(await mcpToggle.getAttribute('aria-pressed'),'true');
            assert.match(await mcpToggle.getAttribute('title'),/Esc/);
            assert.equal(await page.locator('.interface-control-active,.interface-control-message').count(),0,'Successful navigation must not leave a banner');
            await capture(page,prefix+'-mcp-icon-active');
            await page.keyboard.press('Escape');
            await visible(page.getByRole('button',{name:'Управление MCP',exact:true}));
            for(let n=0;n<20&&!revoked;n++)await page.waitForTimeout(100);
            assert.ok(revoked,'Escape must revoke the session');
            assert.equal(await mcpToggle.getAttribute('aria-pressed'),'false');
            assert.equal(await page.locator('.interface-control-message').count(),0,'Escape clears notices');
            await capture(page,prefix+'-mcp-icon-inactive');
            await page.unroute(root);await page.unroute(root+'/'+id+'/poll');await page.unroute(root+'/'+id);
          });
          if(role==='orchestra')await check(page,prefix+'-infrastructure-workspaces',async()=>{
            const fixture={
              '/api/v1/managed/development-team':{owner:true},
              '/api/v1/managed/infrastructure-setup':{localAvailable:true,targets:[]},
              '/api/v1/managed/infrastructure-maintenance':{installed:true,workerState:'reporting',source:'host-socket',socketAvailable:true,components:['orchestra','docker','lmstudio','voice','postgres-service','database'].map(name=>({name,state:'available',message:'Служба готова',checkedAt:now}))},
              '/api/v1/orchestra/update':{phase:'current',protocol:2,maintenance:{state:'ready',release:'v1.0.0-beta.7-r3.2.37',checkedAt:now}},
              '/api/v1/orchestra/update/maintenance':{available:true,automatic:true,independent:{state:'ready',checkedAt:now}},
              '/api/v1/orchestra/update/plan':{action:'healthy',reason:'Все проверяемые службы готовы',checkedAt:now,update:{current:'v1.0.0-beta.7-r3.2.38'},components:[],services:[]},
              '/api/v1/orchestra/update/automatic':{enabled:false,available:true},
              '/api/v1/managed/infrastructure-setup/monitoring-status':{access:'loopback',external:{state:'disabled'},components:[{name:'prometheus',state:'available',checkedAt:now},{name:'grafana',state:'unavailable',checkedAt:now}]},
              '/api/v1/orchestra/self-tests':{latest:{at:now,checks:[{name:'database.connectivity',category:'storage',result:'pass',reason:'Read-only probe',at:now}]},history:[]}
            };
            const handler=route=>route.fulfill({contentType:'application/json',body:JSON.stringify(fixture[new URL(route.request().url()).pathname])});
            for(const path of Object.keys(fixture))await page.route('**'+path,handler);
            try{
              const pages=[['services',['docker'],['Docker / Compose']],['ai',['lmstudio','model-connect'],['LM Studio','Распознавание речи']],['database',['postgres','postgres-native','prepare-postgres','auth-postgres'],['Текущая база','Служба PostgreSQL']],['metrics',['monitoring','metrics-source'],['Prometheus','Grafana']]];
              for(const [section,actions,titles] of pages){
                await page.goto(origin+'/infrastructure/'+section,{waitUntil:'domcontentloaded'});
                const workspace=page.locator('.infra-workspace');
                await visible(workspace);
                if(section==='services'){
                  const action=workspace.locator('.maintenance-action').getByRole('button',{name:'Обновить',exact:true});
                  await visible(action);
                  assert(!(await action.isDisabled()),'Healthy service may check the release');
                  assert.equal(await workspace.locator('.maintenance-confirm').count(),0,'Healthy service must not show repair approval');
                  assert.equal(await workspace.getByRole('checkbox',{name:'Автоматическое обновление Orchestra'}).count(),0);
                  const planPath='/api/v1/orchestra/update/plan',statusPath='/api/v1/orchestra/update';
                  const oldPlan=fixture[planPath],oldStatus=fixture[statusPath];
                  const candidate={tag:'v1.0.0-beta.7-r3.2.46',digest:'sha256:'+'a'.repeat(64)};
                  const update={phase:'ready',protocol:2,current:'v1.0.0-beta.7-r3.2.45',candidate,targets:['orchestra']};
                  fixture[statusPath]=update;
                  fixture[planPath]={...oldPlan,action:'update',reason:'Доступен новый релиз',update,updateFresh:true};
                  await page.reload({waitUntil:'domcontentloaded'});
                  await visible(action);
                  await page.route('**'+planPath,r=>r.request().method()==='POST'?r.fulfill({contentType:'application/json',body:'{"accepted":true}'}):r.fallback());
                  try{
                    let posted=0;const observe=r=>{if(r.url().endsWith('/orchestra/update/plan')&&r.method()==='POST')posted++};page.on('request',observe);
                    await action.click();
                    const approval=workspace.locator('.maintenance-confirm');await visible(approval);
                    assert.equal(posted,0,'Opening update approval must not send an operation');
                    await approval.getByRole('button',{name:'Отмена',exact:true}).click();
                    await approval.waitFor({state:'hidden'});assert.equal(posted,0,'Cancelling update must not send an operation');
                    await action.click();await visible(approval);
                    await approval.getByRole('button',{name:'Подтвердить',exact:true}).click();page.off('request',observe);
                    const tracking=page.getByRole('dialog',{name:/Обновление Orchestra/});
                    await assertModalCentered(tracking,viewport);
                    assert.equal(await tracking.locator('progress').getAttribute('value'),null,'No fabricated progress while waiting');
                    fixture[statusPath]={...update,phase:'downloading',lastTarget:'orchestra',progress:{completed:2,total:6,stage:'verify'}};
                    await tracking.locator('progress[value="2"][max="6"]').waitFor({state:'visible'});
                    await capture(page,prefix+'-update-modal');
                    await tracking.getByRole('button',{name:'Прекратить отслеживание (не отменяет установку)'}).click();
                    await tracking.waitFor({state:'hidden'});
                  }finally{
                    await page.unroute('**'+planPath);
                    await page.route('**'+planPath,handler);
                    fixture[planPath]=oldPlan;fixture[statusPath]=oldStatus;
                  }
                  fixture['/api/v1/orchestra/update/plan'].action='repair';
                  fixture['/api/v1/orchestra/update/plan'].reason='Обнаружена неисправность';
                  await page.reload({waitUntil:'domcontentloaded'});
                  await visible(action);
                  await action.waitFor({state:'visible'});
                  const route='**/api/v1/orchestra/update/plan';
                  await page.route(route,r=>r.request().method()==='POST'?r.fulfill({contentType:'application/json',body:'{"accepted":true}'}):r.fallback());
                  try{
                    await action.click();
                    const approval=workspace.locator('.maintenance-confirm');await visible(approval);
                    const sent=page.waitForRequest(r=>r.url().endsWith('/orchestra/update/plan')&&r.method()==='POST');
                    await approval.getByRole('button',{name:'Подтвердить',exact:true}).click();
                    const request=await sent;assert.equal(request.postDataJSON().action,'repair');assert.equal(request.postDataJSON().confirmed,true);
                    await visible(workspace.getByText('Запрос принят. Проверяем результат.'));
                  }finally{
                    await page.unroute(route);
                    await page.route(route,handler);
                    fixture['/api/v1/orchestra/update/plan'].action='healthy';
                  }
                }
                if(section==='metrics'){
                  await visible(workspace.getByText('Локальная доступность: Готово'));
                  await visible(workspace.locator('a[href="http://localhost:9090"]'));
                  await visible(workspace.locator('a[href="http://localhost:3000"]'));
                  await visible(workspace.getByRole('button',{name:'Открыть внешний доступ'}));
                  assert(await workspace.getByRole('button',{name:'Открыть внешний доступ'}).isDisabled());
                  await visible(workspace.getByText('Внешний доступ отключён',{exact:true}));
                }
                const selector=workspace.getByLabel('Компонент',{exact:true});
                await visible(selector);
                assert.deepEqual(await selector.locator('option').evaluateAll(options=>options.map(o=>o.value)),actions);
                assert.deepEqual(await workspace.locator('.infra-status-card h3').allTextContents(),section==='services'?['Orchestra',...titles]:titles);
                await visible(workspace.getByLabel('Сервер',{exact:true}));
                assert.equal(await workspace.getByLabel('Сервер',{exact:true}).inputValue(),'@local');
                for(const [theme,style] of combinations){
                  await switchAppearance(page,theme,style);await noHorizontalOverflow(page);
                  await capture(page,prefix+'-infra-'+section+'-'+theme+'-'+style);
                }
              }
              for(const kind of ['macro','micro']){
                await page.goto(origin+'/infrastructure/graphs/'+kind,{waitUntil:'domcontentloaded'});
                const card=page.locator('.control-graph-node').first();
                await visible(card);
                const old=await card.evaluate(el=>parseFloat(el.style.left));
                await card.focus();await card.press('ArrowRight');
                await page.waitForFunction(({id,old})=>parseFloat(document.querySelector('.control-graph-node')?.style.left??'0')>old,{id:kind,old});
                await page.getByRole('button',{name:'Сбросить расположение'}).click();
                await noHorizontalOverflow(page);
                await capture(page,prefix+'-'+kind+'-graph');
              }
              await page.goto(origin+'/infrastructure/self-tests',{waitUntil:'domcontentloaded'});
              await visible(page.locator('.runtime-test-check').getByText('database.connectivity',{exact:true}));
              assert.equal(await page.locator('.runtime-test-summary .runtime-test-tile').count(),4);
              await noHorizontalOverflow(page);
              await visible(page.getByRole('button',{name:'Отчёт автотестов'}));
              await capture(page,prefix+'-self-tests');
              await page.goto(origin+'/diagnostics',{waitUntil:'domcontentloaded'});
              await visible(page.locator('.chart-line').first());
              assert.equal(await page.getByLabel('Компонент',{exact:true}).count(),0);
              assert.equal(await page.locator('.infra-workspace').count(),0);
              const reportRoute='**/api/v1/orchestra/diagnostics/report?format=*';
              await page.route(reportRoute,route=>route.fulfill({contentType:'application/octet-stream',body:'fixture-diagnostic-report'}));
              try{
                for(const format of ['json','txt','xlsx']){
                  await page.getByLabel('Формат отчёта',{exact:true}).selectOption(format);
                  const download=page.waitForEvent('download');
                  await page.getByRole('button',{name:'Скачать отчёт',exact:true}).click();
                  assert((await download).suggestedFilename().endsWith('.'+format));
                }
              }finally{await page.unroute(reportRoute)}
              await noHorizontalOverflow(page);
            }finally{for(const path of Object.keys(fixture))await page.unroute('**'+path,handler)}
          });
          if(role==='orchestra')await check(page,prefix+'-public-downloads-fullscreen',async()=>{
            await page.goto(origin+'/desktop-downloads',{waitUntil:'domcontentloaded'});
            const screen=page.locator('.desktop-downloads-public');
            await visible(screen);
            await visible(screen.getByRole('link',{name:'Скачать AuditDesktop для Windows x64 на GitHub'}));
            for(const [theme,style] of combinations){
              await switchAppearance(page,theme,style);
              const layout=await screen.evaluate(el=>{
                const r=el.getBoundingClientRect(),hero=el.querySelector('.desktop-download-hero').getBoundingClientRect(),footer=el.querySelector('footer').getBoundingClientRect();
                return {width:r.width,left:r.left,heroWidth:hero.width,height:r.height,footerBottom:footer.bottom,viewportWidth:document.documentElement.clientWidth,viewportHeight:innerHeight};
              });
              assert(Math.abs(layout.width-layout.viewportWidth)<=1&&Math.abs(layout.left)<=1,'Public downloads must fill viewport width '+JSON.stringify(layout));
              assert(Math.abs(layout.heroWidth-layout.viewportWidth)<=1,'Download hero must be full bleed');
              assert(layout.height>=layout.viewportHeight-1&&layout.footerBottom>=layout.viewportHeight-1,'Download page must fill viewport height');
              await checkArtwork(page,theme,style,'.desktop-downloads-public .desktop-download-hero','profile');
              await noHorizontalOverflow(page);
              await capture(page,prefix+'-public-downloads-'+theme+'-'+style);
            }
            assert.equal(await screen.locator('.desktop-download-card').count(),4);
            await visible(screen.locator('.desktop-download-card[data-product="android"]'));
            await visible(screen.getByRole('heading',{name:'MysticEgo Mobile · Android'}));
            assert.equal(await screen.locator('.desktop-download-platforms a').count(),6);
            const guide=screen.locator('[data-product="audit"]').getByRole('button',{name:'Как установить',exact:true});
            await guide.click();
            const dialog=page.getByRole('dialog',{name:'Установка · AuditDesktop'});
            await visible(dialog);
            assert.equal(await dialog.evaluate(node=>node.matches(':modal')),true);
            const modalBounds=await dialog.boundingBox();
            assert(modalBounds.x>=0&&modalBounds.y>=0);
            assert(modalBounds.x+modalBounds.width<=viewport.width+1);
            const close=dialog.getByRole('button',{name:'Закрыть',exact:true});
            await close.focus();
            await page.keyboard.press('Tab');
            assert(await dialog.evaluate(node=>node.contains(document.activeElement)),'modal must retain keyboard focus');
            const preferences=screen.locator('.public-preferences');
            assert.equal(await preferences.evaluate(node=>{
              const rect=node.getBoundingClientRect();
              const target=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
              return node.contains(target);
            }),false,'preferences must remain behind the modal');
            await page.keyboard.press('Escape');
            await dialog.waitFor({state:'hidden'});
            assert.equal(await guide.evaluate(node=>document.activeElement===node),true);

            await screen.locator('a[href="#applications"]').click();
            assert.equal(new URL(page.url()).hash,'#applications');
          });
          if(role==='orchestra')await check(page,prefix+'-public-license',async()=>{
            await page.goto(origin+'/license',{waitUntil:'domcontentloaded'});
            await visible(page.locator('.license-document'));
            await noHorizontalOverflow(page);
            await page.reload({waitUntil:'domcontentloaded'});
            await visible(page.locator('.license-document'));
            const document=await page.request.get(origin+'/license.txt');
            assert(document.ok());
            assert.match(await document.text(),/^# PolyForm Noncommercial License 1\.0\.0/);
            assert.match(await page.locator('.license-document').innerText(),/Copyright License/);
            const toc=page.locator('.license-toc');
            await toc.getByRole('link',{name:'Copyright License',exact:true}).click();
            assert.equal(new URL(page.url()).hash,'#copyright-license');
          });
          if(role==='orchestra')for(const [route,title] of [['game','Ether and Chaos'],['finance','На что нужны средства'],['investors','Инвесторам и партнёрам']]){
            await check(page,prefix+'-public-'+route,async()=>{
              await page.goto(origin+'/'+route,{waitUntil:'domcontentloaded'});
              await visible(page.getByRole('heading',{name:title,level:1}));
              assert.equal(await page.locator('.mystic-public-navigation [aria-current=page]').getAttribute('href'),'/'+route);
              if(viewport.width===390){
                const toggle=page.locator('.public-nav-toggle');
                await toggle.click();
                await visible(page.locator('.mystic-public-navigation [aria-current=page]'));
                await page.locator('.mystic-public-navigation [aria-current=page]').press('Escape');
                assert.equal(await toggle.getAttribute('aria-expanded'),'false');
              }
              if(route==='game'){
                await page.locator('.world-cover img').evaluate(img=>img.decode());
                await page.locator('a[href="#journey"]').click();
                assert.equal(new URL(page.url()).hash,'#journey');
              }
              if(route==='finance'){
                await page.getByRole('spinbutton',{name:'Платящих площадок'}).fill('0');
                await visible(page.getByText('Не окупается',{exact:true}));
                await page.getByRole('button',{name:'Сбросить пример'}).click();
              }
              await noHorizontalOverflow(page);
              await capture(page,prefix+'-public-'+route);
            });
          }
          if(role==='orchestra')for(const route of ['studio','developer'])await check(page,prefix+'-landing-'+route,async()=>{
            await page.goto(origin+'/'+route,{waitUntil:'domcontentloaded'});
            const hero=page.locator('.landing-hero'),nav=page.locator('.mystic-public-navigation');
            await visible(hero);
            for(const [theme,style] of combinations){
              await switchAppearance(page,theme,style);
              await checkArtwork(page,theme,style,'.landing-hero',route==='studio'?'overview':'profile');
              const size=await hero.evaluate(el=>{const r=el.getBoundingClientRect(),n=document.querySelector('.mystic-public-navigation').getBoundingClientRect(),copy=getComputedStyle(el.querySelector('.landing-hero-copy'));return {width:r.width,height:r.height,navHeight:n.height,viewportWidth:document.documentElement.clientWidth,viewportHeight:innerHeight,copyBg:copy.backgroundColor,copyBorder:copy.borderTopWidth}});
              assert(Math.abs(size.width-size.viewportWidth)<=2,'Landing must span viewport width');
              assert(size.height+size.navHeight>=size.viewportHeight-45,'First screen must fill viewport');
              assert.equal(size.copyBg,'rgba(0, 0, 0, 0)');assert.equal(size.copyBorder,'0px');
              await noHorizontalOverflow(page);
              await capture(page,prefix+'-landing-'+route+'-'+theme+'-'+style);
            }
            const target=route==='studio'?'projects':'experience';
            await hero.locator('a[href="#'+target+'"]').click();
            assert.equal(new URL(page.url()).hash,'#'+target);
            await visible(page.locator('#'+target));
            if(route==='studio'){
              assert.equal(await page.locator('#model').count(),0);await visible(page.locator('#partners'));
              await page.locator('a[href="#ether-art"]').click();
              assert.equal(new URL(page.url()).hash,'#ether-art');
              const gallery=page.locator('#ether-art');
              for(const [selector,count] of [['.ether-art-portraits img',4],['.ether-art-costumes img',3],['.ether-art-glyphs img',4]]){
                const artwork=gallery.locator(selector);
                assert.equal(await artwork.count(),count);
                for(const image of await artwork.all()){
                  await image.scrollIntoViewIfNeeded();
                  await image.evaluate(img=>img.decode());
                }
              }
              await noHorizontalOverflow(page);
              await capture(page,prefix+'-ether-art-gallery');
              const spaces=page.locator('#spaces .landing-space-figure img');assert.equal(await spaces.count(),3);
              // Lazy images must enter the viewport before decode(), particularly on mobile.
              const images=[];
              for(let index=0;index<3;index++){
                const picture=spaces.nth(index);
                await picture.scrollIntoViewIfNeeded();
                await page.waitForFunction(i=>{
                  const img=document.querySelectorAll('#spaces .landing-space-figure img')[i];
                  return !!img?.currentSrc&&img.complete&&img.naturalWidth>0;
                },index);
                images.push(await picture.evaluate(async img=>{
                  await img.decode();
                  const r=img.getBoundingClientRect();
                  return {src:img.currentSrc,width:img.naturalWidth,height:img.naturalHeight,ratio:r.width/r.height,fit:getComputedStyle(img).objectFit};
                }));
              }
              assert.equal(new Set(images.map(i=>i.src)).size,3);
              for(const img of images){assert.deepEqual([img.width,img.height],[1672,941]);assert(Math.abs(img.ratio-1672/941)<.02);assert.equal(img.fit,'contain')}
              await hero.locator('a[href="#spaces"]').click();assert.equal(new URL(page.url()).hash,'#spaces');
              await capture(page,prefix+'-studio-spaces');
            }
            else await visible(page.locator('#developer-contact'));
          });
          if(role==='orchestra'&&viewport.width===1440)await check(page,prefix+'-artwork-transition',async()=>{
            await page.goto(origin+'/studio',{waitUntil:'domcontentloaded'});
            await switchAppearance(page,'dark','simplified');
            await page.emulateMedia({reducedMotion:'no-preference'});
            const style=page.getByRole('button',{name:'Насыщенный стиль',exact:true});
            const layer=page.locator('.appearance-art-outgoing');
            const pattern='**/*immersive-dark-overview-*.webp';
            let releaseImage;
            const imageBlocked=new Promise(resolve=>{releaseImage=resolve});
            await page.route(pattern,async route=>{await imageBlocked;await route.fallback()});
            try{
              const interfaceStyle=await style.evaluate(button=>{
                button.click();
                return document.documentElement.dataset.interface;
              });
              assert.equal(interfaceStyle,'immersive','artwork decoding must not delay settings');
              assert.equal(await layer.evaluate(element=>getComputedStyle(element).pointerEvents),'none');
              assert.equal(await layer.isVisible(),true);
              await style.click();
              await rootState(page,'dark','simplified');
              assert.equal(await layer.isVisible(),false,'rapid switches discard the previous layer');
            }finally{
              releaseImage();
              await page.unroute(pattern);
            }

            await style.click();
            await rootState(page,'dark','immersive');
            await layer.waitFor({state:'hidden'});
            await page.emulateMedia({reducedMotion:'reduce'});
            await style.click();
            await rootState(page,'dark','simplified');
            assert.equal(await layer.isVisible(),false,'reduced motion skips the artwork layer');

            await page.goto(origin+'/finance',{waitUntil:'domcontentloaded'});
            const lastRow=page.locator('.economics-row').last();
            await page.getByRole('spinbutton',{name:'Платящих площадок'}).fill('0');
            assert.equal(await lastRow.locator('.gain').evaluate(element=>new DOMMatrix(getComputedStyle(element).transform).a),0);
            assert.equal(await lastRow.locator('.loss').evaluate(element=>new DOMMatrix(getComputedStyle(element).transform).a),1);
            assert.equal(await lastRow.locator('.loss').evaluate(element=>getComputedStyle(element).transitionDuration),'0s');
          });
          if(role==='orchestra'&&viewport.width===1440)await check(page,prefix+'-cinematic',async()=>{
            await page.goto(origin+'/studio',{waitUntil:'domcontentloaded'});
            const scene=page.locator('.cinematic-live');
            await visible(scene);
            await scene.scrollIntoViewIfNeeded();
            const mediaIdentity=await scene.evaluate(el=>{el.dataset.testIdentity='stable';return el.dataset.testIdentity});
            assert.equal(await scene.getAttribute('data-playing'),'false');
            assert.equal(await page.locator('.cinematic-effects').count(),0);
            await page.emulateMedia({reducedMotion:'no-preference'});
            for(const [theme,style] of combinations){
              await switchAppearance(page,theme,style);
              await scene.scrollIntoViewIfNeeded();
              assert.equal(await scene.getAttribute('data-test-identity'),mediaIdentity,'Theme changes must not detach the media DOM node');
              await checkArtwork(page,theme,style,'.studio-hero-cover','overview');
              const image=await scene.locator('img').evaluate(async img=>{await img.decode();const rect=img.getBoundingClientRect();return {src:img.currentSrc,ratio:rect.width/rect.height,fit:getComputedStyle(img).objectFit}});
              assert(image.src.includes(style+'-'+theme+'-hero'));
              assert(Math.abs(image.ratio-21/9)<.08&&image.fit==='contain');
              await page.getByRole('button',{name:'Смотреть сцену',exact:true}).click();
              await scene.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
              await page.waitForFunction(()=>document.querySelector('.cinematic-live')?.getAttribute('data-running')==='true');
              await page.getByRole('button',{name:'Пауза',exact:true}).click();
              assert.equal(await scene.getAttribute('data-running'),'false');
              await page.getByRole('button',{name:'Продолжить',exact:true}).click();
              // The scene pauses off-screen. Clicking its controls can scroll the artwork out of view.
              await scene.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
              await page.waitForFunction(()=>document.querySelector('.cinematic-live')?.getAttribute('data-running')==='true');
              await page.getByRole('button',{name:'Остановить',exact:true}).click();
              assert.equal(await page.locator('.cinematic-effects').count(),0);
              await capture(page,prefix+'-cinematic-'+theme+'-'+style);
            }
            await page.getByRole('button',{name:'Смотреть сцену',exact:true}).click();
            await page.emulateMedia({reducedMotion:'reduce'});
            await page.waitForFunction(()=>!document.querySelector('.cinematic-effects'));
            assert.equal(await page.getByRole('button',{name:'Смотреть сцену',exact:true}).count(),0);
          });
          await check(page,prefix+'-runtime',async()=>assert.deepEqual(errors,[],'uncaught browser exceptions'));
        }catch(error){results.push({label:prefix+'-setup',passed:false,error:String(error)});await page.screenshot({path:resolve(output,prefix+'-setup-failure.png'),timeout:5000}).catch(()=>{})}
        finally{await context.close()}
      }
    }finally{await new Promise(ok=>server.close(ok))}
  }
}finally{
  await browser.close();
  await writeFile(resolve(output,'results.json'),JSON.stringify(results,null,2));
}
const failed=results.filter(r=>!r.passed);
console.log(results.length+' checks; '+failed.length+' failed');
if(failed.length)process.exitCode=1;
