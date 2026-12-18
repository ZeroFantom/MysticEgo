// Built Local web panel, disposable browser and synthetic account. No live club requests.
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../apps/local/dist/',import.meta.url));
const {installed}=JSON.parse(await readFile(resolve(root,'release-info.json'),'utf8'));
const origin='https://club.test';
const token='fixture.'+Buffer.from(JSON.stringify({sub:'operator'})).toString('base64url')+'.fixture';
const calls=[],errors=[];
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
try{
  const page=await browser.newPage({viewport:{width:1280,height:980},locale:'ru-RU',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(tag=>{
    localStorage.setItem('mysticego.guest.presentation',JSON.stringify({language:'ru',font:'modern'}));
    localStorage.setItem('mysticego.release-highlights.local',tag);
    Object.defineProperty(navigator,'userAgentData',{configurable:true,value:{brands:[{brand:'Google Chrome',version:'140'}]}});
  },installed);
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(path==='/mystic-config.js')return route.fulfill({contentType:'text/javascript',
      body:'window.__MYSTIC_CONFIG__='+JSON.stringify({apiUrl:origin,authUrl:origin})});
    if(path.startsWith('/api/v1/club/distribution/')){
      calls.push({format:path.split('/').at(-1),method:request.method(),type:request.headers()['content-type'],
        body:request.postData(),authorization:request.headers().authorization});
      return route.fulfill({json:{invitationId:'fixture-only'}});
    }
    if(path.startsWith('/api/')){
      const routes={
        '/api/auth/login':{accessToken:token,refreshToken:'fixture-only',user:{login:'operator'},expiresAt:new Date(Date.now()+3600000).toISOString()},
        '/api/auth/presentation':{language:'ru',font:'modern'},
        '/api/auth/sessions/current':{active:true},
        '/api/v1/public/runtime':{nodeId:'site',authUrl:origin},
        '/api/v1/managed/context':{rootId:'root',rootName:'Orchestra',orchestraUrl:origin,authUrl:origin,actor:'operator'},
        '/api/v1/managed/topology':[{node:{id:'pc',parentId:'site',kind:'agent',name:'PC1',enabled:true},report:{healthy:['agent']}}],
        '/api/v1/collective/me':{profile:{id:'operator',displayName:'Оператор'},game:{nickname:'Оператор'}},
        '/api/v1/collective/notifications':[],
      };
      return route.fulfill({status:path in routes?200:404,json:routes[path]??{}});
    }
    const file=resolve(root,path==='/setup'?'index.html':'.'+path);
    if(!file.startsWith(resolve(root)+sep))return route.abort();
    return route.fulfill({path:file}).catch(()=>route.abort());
  });
  await page.goto(origin+'/setup');
  await page.getByRole('button',{name:'Только необходимые'}).click();
  await page.locator('#auth-login').fill('operator');
  await page.locator('#auth-password').fill('fixture-password');
  await page.locator('.auth-submit').click();
  const invite=page.getByRole('button',{name:'Создать сетевое приглашение'});
  const download=page.getByRole('button',{name:'Скачать комплект'});
  const invitation=page.getByRole('textbox',{name:'Приглашение для AgentDesktop',exact:true});
  await invite.click();
  await invitation.waitFor();
  assert.equal(calls.length,1);
  assert.equal(calls[0].body,null);
  assert.equal(calls[0].type,undefined);

  await page.locator('summary').filter({hasText:'Подсказки для проверки загрузок'}).click();
  const cs=page.getByRole('textbox',{name:'CS2',exact:true}), dota=page.getByRole('textbox',{name:'Dota 2',exact:true});
  await cs.fill('Абвг');
  assert.equal(await invitation.count(),0);
  const names=Array.from({length:32},(_,i)=>'Test'+i);
  for(const input of ['abc','a-12','12345','../Sample','Sample.exe','-Sample','Sample_','Test:123',
    'A'.repeat(49),'test-x\nTest_X','My Name\nmyname','S_e-t U p','dota2','Новая строка\n\nНОВАЯСТРОКА',[...names,'Extra'].join('\n')]){
    await cs.fill(input);
    assert.equal(await cs.getAttribute('aria-invalid'),'true');
    assert(await invite.isDisabled()&&await download.isDisabled());
  }
  assert.equal(calls.length,1);
  await cs.fill(names.join('\n'));
  await dota.fill('A'.repeat(48));
  assert(await invite.isEnabled());
  await dota.fill('loader');
  assert(await invite.isDisabled());
  await cs.fill('  Пример 1 \n\nЭлемент-А');
  await dota.fill('Пример 1\nЭлемент_Б');
  const expected={cs2:['Пример 1','Элемент-А'],dota2:['Пример 1','Элемент_Б']};
  await invite.click();
  await invitation.waitFor();
  assert.equal(calls.at(-1).format,'assignment');
  assert.deepEqual(JSON.parse(calls.at(-1).body),expected);
  await dota.fill('Пример 1\nЭлемент_Б\n');
  assert.equal(await invitation.count(),0);
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:980});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.VISUAL_OUTPUT){
      await mkdir(process.env.VISUAL_OUTPUT,{recursive:true});
      await page.screenshot({path:resolve(process.env.VISUAL_OUTPUT,'local-club-names-'+width+'.png'),animations:'disabled'});
    }
  }
  for(const format of ['windows','linux','assignment']){
    await page.locator('select').filter({has:page.locator('option[value="windows"]')}).selectOption(format);
    const [file]=await Promise.all([page.waitForEvent('download'),download.click()]);
    assert.equal(file.suggestedFilename(),format==='assignment'?'club-assignment.json':'MysticEgo-Agent-'+format+'.zip');
    const call=calls.at(-1);
    assert.equal(call.format,format);
    assert.equal(call.method,'POST');
    assert.equal(call.type,'application/json');
    assert.equal(call.authorization,'Bearer '+token);
    assert.deepEqual(JSON.parse(call.body),expected);
  }
  await cs.fill('  \n');
  await invite.click();
  await invitation.waitFor();
  assert.deepEqual(JSON.parse(calls.at(-1).body),{cs2:[],dota2:expected.dota2});
  await dota.fill(' ');
  await invite.click();
  await invitation.waitFor();
  assert.equal(calls.length,7);
  assert.equal(calls.at(-1).body,null);
  assert.deepEqual(errors,[]);
  console.log('PASS Local distribution — optional per-game names, validation, legacy POST and invitation reset');
}finally{await browser.close()}
