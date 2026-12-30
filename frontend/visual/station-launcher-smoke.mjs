import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {chromium} from 'playwright';

const desktop = new URL('../../desktop/', import.meta.url);
const types = {'.mjs':'text/javascript','.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png'};
const origin = 'http://station.test';
const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});

async function openStation(isAgent, width, actor='Owner',catalog,deviceScaleFactor=1) {
  const page = await browser.newPage({viewport: {width, height: 800},deviceScaleFactor});
  await page.route(origin + '/**', async route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!/^(station|control)\/((?:appearance-art|knowledge)\/)?[\w.-]+$/.test(path) || !types[extname(path)]) {
      return route.abort();
    }
    await route.fulfill({contentType: types[extname(path)], body: await readFile(new URL(path, desktop))});
  });
  await page.addInitScript(({agent,actor,catalog}) => {
    window.fixture = {
      isAgent: agent, actor, node: null, platform: 'linux', clubAvailable: false,
      online: false, running: false, personalOnline: !agent, personalRunning: !agent,
      orchestraOnline:actor&&!agent?true:null,chatMode:'online',
      central: 'https://orchestra.test', accountGeneration: 1, globals: [], logs: [], features: {apps: {}}
    };
    window.auditKnowledge = {knowledge:async ({op,generation}) => {
      if(op==='select' && generation===1) return {ok:true,folder:'Vault',count:1};
      throw Error('Unexpected memory request');
    }};
    window.journalCalls=[];
    window.auditKnowledge.decisions=async payload=>{
      window.journalCalls.push(payload);
      if(payload.op==='list')return {ok:true,entries:[]};
      throw Error('Unexpected journal operation');
    };
    window.requests=[];
    window.ownerCalls=[];
    window.deviceReads=[];
    window.deviceCalls=[];
    window.deviceData=catalog??{platform:'linux',devices:[]};
    window.calls = [];
    window.station = new Proxy({}, {get: (_, method) => async (...args) => {
      if(['pc-stats','owner-profile','vrm-setting'].includes(method)){
        if(agent||!window.fixture.actor||args[0]!==window.fixture.accountGeneration)throw Error('Owner mismatch');
        window.ownerCalls.push([method,...args]);
        if(method==='pc-stats')return {cpuPercent:25,ramUsed:4e9,ramTotal:8e9,diskUsed:null,diskTotal:null};
        if(method==='vrm-setting')return {ok:true,status:'applied'};
        if(window.deferProfile)await new Promise(resolve=>window.finishProfile=resolve);
        return {nickname:'Sample',statusText:'<img src=private>',createdAt:'2026-03-01T10:00:00Z',lastLoginAt:null};
      }
      if(method==='registration-documents')return new Promise((resolve,reject)=>window.requests.push({resolve,reject}));
      if (method === 'snapshot') return structuredClone(window.fixture);
      if(method==='assistant-current')return !agent&&!!window.fixture.actor&&args[0]===window.fixture.accountGeneration&&window.allowAim!==false;
      if(method==='avatar-command'&&args.length===4)window.aimStart=performance.now();
      if(method==='devices-list'){
        window.deviceReads.push(...args);
        if(window.deviceFailure)throw Error('SECRET');
        const data=structuredClone(window.deviceData);
        if(window.deferDevices){
          window.deferDevices=false;
          await new Promise(resolve=>window.releaseDevices=resolve);
        }
        return data;
      }
      if(['devices-apply','devices-activate','devices-install','devices-revoke'].includes(method)){
        window.deviceCalls.push([method,...args]);
        if(window.deferAction){
          window.deferAction=false;
          await new Promise(resolve=>window.releaseAction=resolve);
        }
        return window.deviceResult??{ok:true,reason:'ok'};
      }
      if (method === 'audit-environment') {
        window.environmentChecks=(window.environmentChecks??0)+1;
        if(window.failCheck)throw Error('/home/private/SECRET');
        return window.environment??{runtime:'found',avatar:'found',model:'found',graphics:'wayland',
          playback:'noPlayer',voice:'missing',hearing:'unavailable'};
      }
      if (method === 'presentation') return {language:'en',theme:'dark',interfaceStyle:'simplified',...window.presentationFixture};
      if(method==='hearing-segment'){
        const [owner,bytes]=args;
        if(owner!==1||!(bytes instanceof Uint8Array)||bytes.length<32||bytes[0]!==0x1a)throw Error('Invalid WebM');
        window.heard=window.utterance??'Как дела?';
        return window.heard;
      }
      window.calls.push([method, ...args]);
      if(method==='avatar-command')return window.avatarResult??{ok:true};
      if(method==='assistant-launch')return {ok:false,reason:'unknown'};
      if(method==='hearing-start')return window.hearingStatus;
      if(method==='message-notices'){
        if(agent||args[0]!==window.fixture.accountGeneration||typeof args[1]!=='boolean')throw Error('Owner mismatch');
        window.fixture.features.messageNotices=args[1];
        return;
      }
      if(method==='tts-options')return {orchestra:window.fixture.central,local:true,cloud:null};
      if(method==='tts-enable')return true;
      if(method==='tts-speak')return window.testAudio??{error:'package-empty'};
      if(method==='chat-mode')return window.fixture.chatMode=args[0];
      if(method==='chat-history'){
        if(args[1]==='offline')return [];
        return [{id:'0',role:'assistant',at:'2026-03-01T10:12:00Z',text:window.historyText??'<img src=x>'}];
      }
      if (method === 'chat-send') return [
        {id:'1',role:'user',at:'2026-03-01T10:12:01Z',text:args[0]},
        {id:'2',role:'assistant',at:'2026-03-01T10:12:02Z',text:window.replyText??'Reply'}
      ];
      if (method === 'chat-clear') return [];
    }});
  }, {agent:isAgent,actor,catalog});
  return page;
}

async function checkDeviceTools(){
  const mouse={key:'mouse-one',label:'Logitech G502 SE HERO',revision:'2701',reason:'ready',provider:'libratbag',
    alternatives:['OpenRGB'],install:null,zones:[
      {zone:0,name:'Светодиод 1',mode:'on',color:'#20CBAD',canRestore:false},
      {zone:1,name:'Светодиод 2',mode:'breathing',color:'#7d64ff',canRestore:true}
    ]};
  const missing={key:'mouse-two',label:'Logitech G502 HERO',revision:'2521',reason:'missing',
    provider:'libratbag',alternatives:[],install:'ratbagd',zones:[]};
  const page=await openStation(false,1100,'Owner',{platform:'linux',devices:[mouse,missing]});
  await page.clock.install();
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  await page.locator('.station-nav [data-screen=overview]').click();
  await page.locator('#tools-shortcut').click();
  assert.equal(await page.locator('.station-nav [data-screen=devices]').getAttribute('aria-current'),'page');
  const panel=page.locator('#device-tools'),item=id=>page.locator('#devices-'+id);
  const update=async patch=>{
    await page.evaluate(value=>Object.assign(window.deviceData,value),patch);
    await item('refresh').click();
    await page.waitForSelector('#devices-refresh[aria-busy=false]');
  };
  await item('lighting').waitFor();
  assert.equal(await item('hex').inputValue(),'#20CBAD');
  assert(await item('restore').isDisabled());
  assert.deepEqual(await page.evaluate(()=>window.deviceCalls),[]);
  assert.deepEqual(await page.evaluate(()=>window.deviceReads),[1]);
  await item('zone').selectOption('1');
  for(const [language,label] of [['zh-CN','应用颜色'],['ko','색상 적용'],['ru','Применить цвет'],['en','Apply color']]){
    await page.locator('#presentation-controls select').first().evaluate((el,value)=>{
      el.value=value;
      el.dispatchEvent(new Event('change'));
    },language);
    assert.equal(await item('apply').innerText(),label);
    await page.waitForFunction(()=>document.querySelector('#screen-title').textContent===
      document.querySelector('.station-nav [aria-current] span:last-child').textContent);

    for(const width of [395,680,1100]){
      await page.setViewportSize({width,height:800});
      assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.offsetWidth===el.parentElement.clientWidth));
      assert(await page.locator('#workspace').evaluate(el=>el.scrollWidth<=el.clientWidth));
      assert(await item('lighting').evaluate(el=>el.scrollWidth<=el.clientWidth));
      if(language==='ru'&&process.env.DEVICE_SHOTS){
        await page.screenshot({path:process.env.DEVICE_SHOTS+'/audit-devices-'+width+'.png',animations:'disabled'});
      }
    }
  }
  assert.equal(await item('zone').inputValue(),'1');
  await item('hex').fill('#ZZ1234');
  assert(await item('apply').isDisabled());
  await item('hex').fill('#abc123');
  const before=await page.evaluate(()=>window.deviceReads.length);
  await page.evaluate(()=>{window.deviceData.devices.reverse()});
  await page.clock.fastForward(13000);
  await page.waitForFunction(count=>window.deviceReads.length>count,before);
  assert(await item('hex').evaluate(el=>el===document.activeElement));
  assert.equal(await item('hex').inputValue(),'#abc123');
  assert.equal(await item('list').inputValue(),mouse.key);
  assert.equal(await item('zone').inputValue(),'1');
  const reads=await page.evaluate(()=>window.deviceReads.length);
  await page.clock.fastForward(5000);
  assert.equal(await page.evaluate(()=>window.deviceReads.length),reads);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true})});
  await page.clock.fastForward(20000);
  assert.equal(await page.evaluate(()=>window.deviceReads.length),reads);
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
  await item('apply').click();
  assert.match(await item('result').innerText(),/driver confirmed|Драйвер подтвердил/i);
  await item('restore').click();
  assert.match(await item('result').innerText(),/driver reports|Драйвер подтвердил/i);
  await item('swatches').locator('button').last().click();
  assert.equal(await item('hex').inputValue(),'#FF548C');
  await item('list').selectOption(missing.key);
  assert(await item('lighting').isHidden());
  assert(await item('automatic').isVisible());
  assert(!await item('automatic').isChecked());
  await item('install').click();
  await item('automatic').check();
  await update({});
  assert(await item('automatic').isChecked());
  await item('install').click();
  assert(!await item('automatic').isChecked());
  await update({devices:[{...missing,activate:true,install:null,reason:'unavailable'}]});
  assert(await item('install').isHidden());
  await item('activate').click();
  await update({platform:'win32',devices:[{...missing,install:'ghub',activate:true}]});
  assert(await item('automatic').isHidden());
  assert(await item('activate').isHidden());
  assert.match(await item('install').innerText(),/Logitech G HUB/);
  await update({platform:'linux',devices:[{...missing,revision:''}]});
  assert(await item('automatic').isHidden());
  await update({devices:[{...missing,reason:'conflict',install:'UNKNOWN-PACKAGE'}]});
  assert(await item('install').isHidden());
  assert.match(await item('reason').innerText(),/Another app/);
  await update({devices:[mouse]});
  assert.equal(await item('list').inputValue(),'');
  assert(await item('lighting').isHidden());
  await item('list').selectOption(mouse.key);
  await page.evaluate(()=>{window.deviceFailure=true});
  await update({});
  assert(await item('apply').isDisabled());
  assert.doesNotMatch(await panel.innerText(),/SECRET/);
  await page.evaluate(()=>{window.deviceFailure=false;window.deviceResult={ok:false,reason:'cancelled'}});
  await update({});
  await item('apply').click();
  assert.match(await item('result').innerText(),/cancelled/);
  await page.evaluate(()=>{window.deviceResult=null});
  await update({devices:[],automatic:[{key:'permit',label:mouse.label,provider:'ratbagd'}]});
  assert(await item('body').isHidden());
  assert.match(await item('info').innerText(),/No supported/);
  const revoke=item('grants').getByRole('button',{name:/G502 SE HERO/});
  await revoke.focus();
  await page.evaluate(()=>{
    window.deviceData.automatic.unshift({key:'permit-alt',label:'Different mouse',provider:'Piper'});
  });
  await page.clock.fastForward(13000);
  assert(await revoke.evaluate(el=>el===document.activeElement));
  await revoke.click();
  assert.deepEqual(await page.evaluate(()=>window.deviceCalls),[
    ['devices-apply',1,{key:mouse.key,zone:1,color:'#ABC123'}],
    ['devices-apply',1,{key:mouse.key,zone:1,color:'restore'}],
    ['devices-install',1,{key:missing.key,packageId:'ratbagd',automatic:false}],
    ['devices-install',1,{key:missing.key,packageId:'ratbagd',automatic:true}],
    ['devices-activate',1,missing.key],
    ['devices-apply',1,{key:mouse.key,zone:0,color:'#20CBAD'}],
    ['devices-revoke',1,'permit']
  ]);
  await update({reason:'permissions',automatic:[]});
  assert.match(await item('info').innerText(),/access denied/);
  await update({devices:[mouse],reason:null});
  await item('list').selectOption(mouse.key);
  await page.evaluate(()=>{window.deferDevices=true});
  await item('refresh').click();
  await page.waitForFunction(()=>typeof window.releaseDevices==='function');
  await page.evaluate(()=>{
    window.deviceData={platform:'linux',devices:[]};
    Object.assign(window.fixture,{actor:'Another',accountGeneration:2});
  });
  await page.clock.fastForward(2000);
  await page.waitForFunction(()=>window.deviceReads.includes(2));
  await page.evaluate(()=>window.releaseDevices());
  await page.locator('#screen-chat').waitFor();
  await page.locator('.station-nav [data-screen=devices]').click();
  assert.equal(await item('list').locator('option').count(),0);
  assert.equal(await item('grants').locator('li').count(),0);
  assert.doesNotMatch(await panel.innerText(),/Logitech|SECRET/);
  await update({devices:[mouse]});
  await page.evaluate(()=>{window.deferAction=true});
  await item('apply').click();
  assert(await item('apply').isDisabled());
  await page.evaluate(()=>{
    window.deviceData={platform:'linux',devices:[]};
    Object.assign(window.fixture,{actor:'Third',accountGeneration:3});
  });
  await page.clock.fastForward(2000);
  await page.waitForFunction(()=>window.deviceReads.includes(3));
  await page.evaluate(()=>window.releaseAction());
  assert.equal(await item('result').textContent(),'');
  assert.equal(await item('list').locator('option').count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit device controls, scope, reconnect, visibility, owner change, permissions and localization');
}

async function checkAuditEnvironment(){
  const page=await openStation(false,1100,null);
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  const panel=page.locator('#audit-environment');
  await panel.locator('summary').click();
  await panel.getByText('Some features need setup').waitFor();
  assert.equal(await panel.locator('dt').count(),7);
  assert.match(await panel.innerText(),/Wayland/);
  assert.match(await panel.innerText(),/MPRIS/);
  assert.equal(await page.evaluate(()=>window.environmentChecks),1);
  assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  assert.deepEqual(await page.evaluate(()=>window.deviceReads),[]);
  const retry=panel.locator('#environment-retry');
  await page.evaluate(()=>{window.failCheck=true});
  await retry.click();
  await panel.getByText('Check incomplete').waitFor();
  assert.doesNotMatch(await panel.innerText(),/SECRET|Wayland/);
  assert(await page.locator('#audit-sign-in').isEnabled());
  await page.evaluate(()=>{
    window.failCheck=false;
    window.environment={runtime:'found',avatar:'found',model:'found',graphics:'plasma',playback:'mpris',
      voice:'found',hearing:'ready',privatePath:'SECRET'};
  });
  await retry.click();
  await panel.getByText('Components detected').waitFor();
  assert.equal(await page.evaluate(()=>window.environmentChecks),3);
  assert.doesNotMatch(await panel.innerText(),/SECRET/);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit local checks before login, failure recovery, no automatic capture');
}

async function checkAuditShortcuts() {
  const page=await openStation(false,1100);
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  await page.locator('.station-nav [data-screen=overview]').click();
  const quick=page.locator('#audit-quick');
  await quick.waitFor();
  assert.equal(await quick.locator('button').count(),4);
  const panel=page.locator('#audit-environment');
  await panel.locator('summary').click();
  const languages=[['en','Microphone'],['zh-CN','麦克风'],['ko','마이크'],['ru','Микрофон']];
  for(const [language,label] of languages){
    await page.locator('#presentation-controls select').first().evaluate((el,value)=>{
      el.value=value;
      el.dispatchEvent(new Event('change'));
    },language);
    assert.equal(await quick.locator('#quick-hearing strong').innerText(),label);
    await page.waitForFunction(()=>document.querySelector('#screen-title').textContent===
      document.querySelector('.station-nav [aria-current] span:last-child').textContent);
    assert.equal(await panel.locator('#environment-retry').innerText(),{en:'Check again',ru:'Проверить ещё раз',ko:'다시 확인','zh-CN':'重新检查'}[language]);
    for(const width of [395,680,1100]){
      await page.setViewportSize({width,height:800});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert(await quick.evaluate(el=>[el,...el.children].every(item=>item.scrollWidth<=item.clientWidth)));
      assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
      if(language==='ru'&&process.env.ENVIRONMENT_SHOTS){
        const bottom=await panel.evaluate(el=>Math.ceil(el.getBoundingClientRect().bottom+40));
        await page.setViewportSize({width,height:bottom});
        await page.screenshot({path:process.env.ENVIRONMENT_SHOTS+'/audit-environment-'+width+'.png',animations:'disabled'});
        await page.setViewportSize({width,height:800});
      }
      if(process.env.STATION_SHOTS)await page.screenshot({
        path:process.env.STATION_SHOTS+'/audit-actions-'+language+'-'+width+'.png',fullPage:true,animations:'disabled'
      });
    }
  }
  for(const [action,target] of [['quick-hearing','hearing-panel'],['quick-voice','voice-output']]){
    await page.locator('#'+action).click();
    assert(await page.locator('#'+target).evaluate(el=>el.open&&document.activeElement===el.querySelector('summary')));
    await page.locator('.station-nav [data-screen=overview]').click();
  }
  await page.locator('#personal-assistant').click();
  assert(await page.locator('#chat-input').evaluate(el=>el===document.activeElement));
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([name])=>!['chat-history','tts-options'].includes(name))),[]);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit shortcuts, focus, no automatic capture or speech, four languages and three widths');
}

async function checkAuditLayout(){
  // Window dimensions are physical pixels. Emulate the reduced CSS workspace
  // as well as the backing-store scale at 125%, including the user's laptop.
  for(const scale of [1,1.25])for(const language of ['ru','en','zh-CN','ko'])for(const theme of ['light','dark']){
    const page=await openStation(false,1090,'Owner',null,scale);
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.addInitScript(prefs=>{
      window.presentationFixture=prefs;
      window.historyText='https://example.test/'+'a'.repeat(220)+'\nAssistant reply'.repeat(36);
    },{language,theme,uiMotion:'off'});
    await page.goto(origin+'/station/index.html');
    await page.locator('#chat-history article').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement.lang,document.documentElement.dataset.theme,devicePixelRatio]),
      [language,theme,scale]);
    for(const [w,h] of [[1090,795],[1024,720],[1366,768],[1920,1080]]){
      await page.setViewportSize({width:Math.floor(w/scale),height:Math.floor(h/scale)});
      const issues=await page.evaluate(async()=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const issues=[];
        for(const element of document.querySelectorAll('html,#workspace,.station-rail,.station-nav,.station-main,#screen-chat,.conversation,#chat-history,#chat-form')){
          if(element.scrollWidth>element.clientWidth+1)issues.push('horizontal overflow '+(element.id||element.className||element.tagName));
        }
        const shell=document.getElementById('workspace');
        if(shell.scrollHeight>shell.clientHeight+1)issues.push('outer scrollbar');
        for(const id of ['orchestra-status','node-status','chat-input','chat-send','mode-online','mode-offline']){
          const element=document.getElementById(id);
          const box=element.getBoundingClientRect();
          if(!box.width||!box.height||box.left<-.5||box.top<-.5||box.right>innerWidth+.5||box.bottom>innerHeight+.5)
            issues.push('off screen '+id);
        }
        return issues;
      });
      assert.deepEqual(issues,[],[w,h,language,theme,scale].join('/'));
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS Audit chat at four sizes, four languages, two themes, 100% and 125%');
}

async function checkChatModes(){
  const page=await openStation(false,1090);
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1090,height:795});
  await page.goto(origin+'/station/index.html');
  const input=page.locator('#chat-input'),log=page.locator('#chat-history');
  await log.locator('article').waitFor();
  await page.evaluate(()=>Object.assign(window.fixture,{personalOnline:false,personalRunning:false}));
  await page.locator('#node-status[data-state=offline]').waitFor();
  await page.locator('#orchestra-status[data-state=online]').waitFor();
  // Stopping the personal node must not disable the session with Orchestra.
  await input.fill('test online');
  await input.press('Enter');
  await log.getByText('test online').waitFor();
  await input.fill('draft for Orchestra');
  await page.locator('#mode-offline').click();
  await page.locator('#chat-empty').waitFor();
  assert.equal(await log.locator('article').count(),0);
  assert.equal(await input.inputValue(),'');
  await input.fill('test on this PC');
  await input.press('Enter');
  await log.getByText('test on this PC').waitFor();
  assert(await page.locator('#chat-empty').isHidden());
  assert.doesNotMatch(await log.innerText(),/test online|draft for Orchestra/);
  await page.locator('#chat-clear').click();
  assert(await page.locator('#chat-confirm-journal').isHidden());
  await page.locator('#chat-cancel').click();
  await input.fill('local draft');
  await page.locator('#mode-online').click();
  await log.getByText('<img src=x>').waitFor();
  assert.doesNotMatch(await log.innerText(),/test on this PC|local draft/);
  assert.equal(await input.inputValue(),'');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-mode'||m==='chat-send')),[
    ['chat-send','test online',1,'online'],['chat-mode','offline',1],
    ['chat-send','test on this PC',1,'offline'],['chat-mode','online',1]
  ]);
  assert(await page.evaluate(()=>window.calls.some(([m,id,mode])=>m==='chat-history'&&id===1&&mode==='offline')));
  await page.evaluate(()=>Object.assign(window.fixture,{personalOnline:true,personalRunning:true,companionRunning:true,orchestraOnline:false}));
  await page.locator('#node-status[data-state=online]').waitFor();
  await page.locator('#orchestra-status[data-state=offline]').waitFor();
  await page.locator('.station-nav [data-screen=character]').click();
  await page.locator('#character-wave').evaluate(button=>button.click());
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command').length),0);
  await page.locator('#character-wave').click();
  await page.locator('#character-dance').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command')),[
    ['avatar-command',1,'wave','happy'],['avatar-command',1,'dance','happy']
  ]);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit independent connection indicators and mode-specific history, drafts and sends');
}

async function checkButtonGuide(){
  const page=await openStation(false,1100);
  page.setDefaultTimeout(5500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(()=>{window.historyText='Добрый день!'});
  await page.goto(origin+'/station/index.html');
  await page.locator('#presentation-controls select').first().evaluate(el=>{
    el.value='ru';el.dispatchEvent(new Event('change'));
  });
  await page.locator('#node-status[data-state=online]').waitFor();
  await page.locator('#orchestra-status[data-state=online]').waitFor();
  await page.locator('#chat-history').getByText('Добрый день!').waitFor();
  await page.evaluate(()=>{
    window.avatarResult={ok:false}; // An absent avatar must not prevent local navigation.
    window.navigation=[];
    for(const button of document.querySelectorAll('.station-nav button')){
      button.addEventListener('click',event=>{
        if(!event.isTrusted)window.navigation.push([button.dataset.screen,performance.now()]);
      });
    }
  });
  const input=page.locator('#chat-input'),chat=page.locator('#screen-chat');
  const nav=screen=>page.locator('.station-nav [data-screen="'+screen+'"]');
  async function aim(text,screen,click=false){
    await input.fill(text);
    if(click)await page.locator('#chat-send').click();
    else await input.press('Enter');
    const target=nav(screen);
    await page.locator('[data-screen="'+screen+'"][data-assistant-cue="aim"]').waitFor();
    const box=await target.boundingBox();
    const call=await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command').at(-1));
    assert.deepEqual(call,['avatar-command',1,text.startsWith('Покажи')?'point':'press','neutral',
      {x:box.x+box.width/2,y:box.y+box.height/2}]);
  }
  await aim('Покажи кнопку журнал','journal');
  await page.locator('[data-assistant-cue="point"]').waitFor();
  assert(await chat.isVisible());
  assert.deepEqual(await page.evaluate(()=>window.navigation),[]);
  if(process.env.COMMAND_SHOTS)await page.screenshot({path:process.env.COMMAND_SHOTS+'/audit-button-point.png'});
  await aim('Нажми кнопку журнал','journal',true);
  await page.locator('[data-assistant-cue="press"]').waitFor();
  assert(await page.locator('#screen-journal').isVisible());
  const elapsed=await page.evaluate(()=>window.navigation[0][1]-window.aimStart);
  console.log('Audit button contact at '+Math.round(elapsed)+' ms');
  assert(elapsed>=725&&elapsed<=990,'Unexpected contact at '+elapsed+' ms');
  assert.equal(await page.evaluate(()=>window.navigation.length),1);
  if(process.env.COMMAND_SHOTS)await page.screenshot({path:process.env.COMMAND_SHOTS+'/audit-button-press.png'});
  await nav('chat').click();
  const cancel=async change=>{
    await aim('Нажми кнопку инструменты','tools');
    await page.evaluate(change);
    await page.locator('#chat-response').getByText(/Action cancelled|Действие отменено/).waitFor();
    assert(await chat.isVisible());
    assert.equal(await page.evaluate(()=>window.navigation.length),1);
  };
  await cancel(()=>{window.allowAim=false});
  await page.evaluate(()=>{window.allowAim=true});
  await cancel(()=>{document.querySelector('[data-screen=tools]').disabled=true});
  await page.evaluate(()=>{document.querySelector('[data-screen=tools]').disabled=false});
  await cancel(()=>{document.querySelector('#workspace').dispatchEvent(new Event('scroll'))});
  await cancel(()=>{document.querySelector('#chat-refresh').focus()});
  await cancel(()=>{document.querySelector('[data-screen=tools]').style.transform='translateX(12px)'});
  await page.evaluate(()=>{document.querySelector('[data-screen=tools]').style.transform=''});
  await cancel(()=>{window.dispatchEvent(new Event('blur'))});
  await cancel(()=>{window.dispatchEvent(new Event('resize'))});
  await cancel(()=>{document.querySelector('[data-screen=tools]').setAttribute('aria-disabled','true')});
  await page.evaluate(()=>{document.querySelector('[data-screen=tools]').removeAttribute('aria-disabled')});
  await aim('Нажми кнопку оформление','appearance');
  await nav('account').click();
  await page.waitForTimeout(800);
  assert(await page.locator('#screen-account').isVisible());
  assert.equal(await page.evaluate(()=>window.navigation.length),1);
  await nav('chat').click();
  // setViewportSize can resolve before Chromium delivers resize. Wait for the
  // event and a layout frame before arming a gesture that cancels on resize.
  await page.evaluate(()=>{
    window.compactNavigationReady=false;
    window.addEventListener('resize',()=>requestAnimationFrame(()=>{window.compactNavigationReady=true}),{once:true});
  });
  await page.setViewportSize({width:395,height:800});
  await page.waitForFunction(()=>window.compactNavigationReady&&innerWidth===395);
  await aim('Нажми кнопку оформление','appearance');
  await page.locator('#screen-appearance').waitFor();
  assert.equal(await page.evaluate(()=>window.navigation.length),2);
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-send').length),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit button cue, one click at contact, no avatar, focus/scroll/geometry/owner cancellation');
}

async function checkAssistantCommands(){
  const page=await openStation(false,1100);
  page.setDefaultTimeout(7500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(()=>{
    window.historyText='открой журнал';
    window.replyText='запусти приложение music';
    window.replies=window.stops=0;
    window.addEventListener('audit-reply',()=>window.replies++);
    window.addEventListener('audit-speech-stop',()=>window.stops++);
  });
  const chat=page.locator('#screen-chat'),input=page.locator('#chat-input'),feedback=page.locator('#chat-feedback');
  const log=page.locator('#chat-history');
  const send=async value=>{await input.fill(value);await input.press('Enter')};
  await page.goto(origin+'/station/index.html');
  await log.getByText('открой журнал').waitFor();
  assert(await chat.isVisible());
  await send('Что значит «кивни»?');
  await log.getByText('запусти приложение music').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.map(([m])=>m)),['chat-history','chat-send']);
  const before=await log.innerText();
  await send('Что ты умеешь?');
  assert(await feedback.isVisible());
  assert(await page.locator('#chat-examples').isVisible());
  assert.equal(await log.innerText(),before);
  await page.locator('#chat-examples').getByText('Wave',{exact:true}).click();
  assert.equal(await input.inputValue(),'Wave');
  assert.deepEqual(await page.evaluate(()=>window.calls.map(([m])=>m)),['chat-history','chat-send']);
  await page.locator('#chat-send').click();
  assert.match(await feedback.innerText(),/Sent to avatar/);
  await send('кивни!');
  await send('Улыбнись');
  await send('присядь');
  await send('потанцуй');
  await send('Стоп');
  assert.equal(await page.evaluate(()=>window.stops),1);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command').map(row=>row.slice(1))),[
    [1,'wave','happy'],[1,'nod','neutral'],[1,'idle','happy'],[1,'sit','neutral'],[1,'dance','happy'],[1,'stop','neutral']
  ]);
  await page.evaluate(()=>{window.avatarResult={ok:false};window.fixture.personalOnline=false;window.fixture.personalRunning=false});
  await send('помаши');
  assert.match(await feedback.innerText(),/Avatar unavailable/);
  await send('проверь подключение');
  assert.match(await feedback.innerText(),/personal Audit node is offline/);
  await input.fill('Запусти приложение music');
  await page.locator('#chat-form').evaluate(form=>{
    form.dispatchEvent(new Event('submit',{cancelable:true}));
    form.requestSubmit();
    form.querySelector('#chat-send').click();
    form.querySelector('#chat-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  });
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='assistant-launch').length),0);
  await send('Запусти приложение music');
  assert.match(await feedback.innerText(),/Unknown alias.*Tools/);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='assistant-launch')),[['assistant-launch',1,'music']]);
  assert.equal(await log.innerText(),before);
  assert.equal(await page.evaluate(()=>window.replies),1);
  for(const [command,target] of [['открой настройки','appearance'],['открой журнал','journal'],['покажи инструменты','tools']]){
    await send(command);
    assert(await page.locator('#screen-'+target).isVisible());
    assert.match(await feedback.innerText(),/Opened/);
    await page.locator('.station-nav [data-screen=chat]').click();
  }
  await page.locator('#presentation-controls select').first().evaluate(el=>{
    el.value='ru';el.dispatchEvent(new Event('change'));
  });
  await page.locator('.station-nav [data-screen=overview]').click();
  await page.evaluate(()=>{window.historyText='Добрый день!'});
  await page.locator('#personal-assistant').click();
  await page.locator('#node-status[data-state=offline]').waitFor();
  await page.locator('#orchestra-status[data-state=online]').waitFor();
  await log.getByText('Добрый день!').waitFor();
  await send('Что ты умеешь?');
  for(const width of [395,680,1100]){
    await page.setViewportSize({width,height:800});
    assert(await page.locator('#workspace').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert(await page.locator('#chat-examples').evaluate(el=>el.scrollWidth<=el.clientWidth));
    if(process.env.COMMAND_SHOTS)await page.screenshot({
      path:process.env.COMMAND_SHOTS+'/audit-commands-'+width+'.png',animations:'disabled'
    });
  }
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-send').length),1);
  await page.evaluate(()=>Object.assign(window.fixture,{actor:'Other',accountGeneration:2}));
  await feedback.waitFor({state:'hidden'});
  assert.equal(await page.locator('#chat-response').textContent(),'');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit owner commands, navigation, avatar, aliases and isolation from LM/history');
}

async function checkHearing(){
  const page=await openStation(false,395);
  page.setDefaultTimeout(7500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  await page.locator('#screen-chat').waitFor();
  await page.locator('#hearing-panel summary').click();
  await page.locator('#chat-input').fill('keep this draft');
  const stop=page.locator('#hearing-stop');
  const start=page.locator('#hearing-start');
  assert(await stop.isHidden());
  // A local oscillator drives the real Web Audio and WebM/Opus path. No
  // physical devices or remote services are involved.
  await page.evaluate(()=>{
    window.hearingStatus='unavailable';
    window.captures=0;
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async options=>{
      if(options.video!==false)throw Error('audio only');
      window.captures++;
      const context=window.audioTest=new AudioContext();
      const tone=context.createOscillator(),gain=context.createGain();
      const target=context.createMediaStreamDestination();
      tone.connect(gain).connect(target);
      gain.gain.value=0.25;
      tone.start();
      await context.resume();
      gain.gain.setValueAtTime(0,context.currentTime+0.9);
      window.testTrack=target.stream.getAudioTracks()[0];
      return target.stream;
    }}});
    window.addEventListener('audit-reply',event=>window.testReply=event.detail);
  });
  await start.click();
  await page.locator('#hearing-state').getByText(/127\.0\.0\.1/).waitFor();
  assert.equal(await page.evaluate(()=>window.captures),0);
  await page.evaluate(()=>window.hearingStatus='ready');
  await page.locator('#hearing-questions').check();
  await start.click();
  await stop.waitFor();
  assert(await page.locator('.window-frame').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.locator('.station-nav [data-screen=overview]').click();
  assert(await stop.isVisible());
  assert(await page.locator('#quick-hearing .mic-on').isVisible());
  await page.waitForFunction(()=>window.testReply);
  assert.deepEqual(await page.evaluate(()=>window.testReply),{generation:1,text:'Reply'});
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-send')),[['chat-send','Как дела?',1,'online']]);
  assert.equal(await page.locator('#chat-input').inputValue(),'keep this draft');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='hearing-start').at(-1)),['hearing-start',1,true,false,'online']);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('audit-speaking',{detail:true})));
  assert.equal(await page.evaluate(()=>window.testTrack.enabled),false);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('audit-speaking',{detail:false})));
  await page.waitForFunction(()=>window.testTrack.enabled);
  await stop.click();
  assert(await page.locator('#quick-hearing .mic-off').isVisible());
  assert.equal(await page.evaluate(()=>window.testTrack.readyState),'ended');
  await page.evaluate(()=>window.audioTest.close());
  await page.locator('#personal-assistant').click();
  await page.evaluate(()=>{window.utterance='Помаши'});
  await start.click();
  const approval=page.locator('#chat-approval');
  await approval.waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command').length),0);
  await page.locator('#chat-accept').click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command')),[['avatar-command',1,'wave','happy']]);
  assert.equal(await page.locator('#chat-input').inputValue(),'keep this draft');
  await stop.click();
  await page.evaluate(()=>window.audioTest.close());
  await page.evaluate(()=>{window.utterance='Нажми кнопку журнал'});
  await start.click();
  await approval.waitFor();
  await page.locator('#chat-accept').evaluate(el=>el.click());
  assert(await approval.isVisible());
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='avatar-command').length),1);
  await page.locator('#chat-accept').click();
  await page.locator('#screen-journal').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(([m,,kind])=>m==='avatar-command'&&kind==='press').length),1);
  await stop.click();
  await page.evaluate(()=>window.audioTest.close());
  await page.locator('.station-nav [data-screen=chat]').click();
  await page.evaluate(()=>{window.utterance='запусти приложение music'});
  await start.click();
  await page.waitForFunction(()=>window.heard===window.utterance);
  assert(await approval.isHidden());
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='assistant-launch').length),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-send').length),1);
  await stop.click();
  await page.evaluate(()=>{window.utterance=null;return window.audioTest.close()});
  await page.locator('#hearing-background').check();
  const simulateHidden=hidden=>page.evaluate(value=>{
    Object.defineProperty(document,'hidden',{value,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  // A missing tray must downgrade to foreground-only operation.
  await start.click();
  await page.waitForFunction(()=>window.testTrack.readyState==='live');
  await simulateHidden(true);
  await stop.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.testTrack.readyState),'ended');
  await page.evaluate(()=>window.audioTest.close());
  await simulateHidden(false);
  await page.evaluate(()=>window.hearingStatus='background');
  await start.click();
  await page.waitForFunction(()=>window.testTrack.readyState==='live');
  await simulateHidden(true);
  assert.equal(await page.evaluate(()=>window.testTrack.readyState),'live');
  await page.waitForFunction(()=>window.calls.filter(([m])=>m==='chat-send').length===2);
  await simulateHidden(false);
  await page.evaluate(()=>Object.assign(window.fixture,{accountGeneration:2,actor:'Other'}));
  await stop.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.testTrack.readyState),'ended');
  assert.equal(await page.locator('#hearing-questions').isChecked(),false);
  assert.equal(await page.locator('#hearing-background').isChecked(),false);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit hands-free chat with synthetic WebM, stop and profile change');
}

async function checkPeripherals(page,nav,section){
  const pad = page.locator('#peripheral-pad');
  const received = pad.locator('[data-received]');
  const start = page.locator('#peripheral-start');
  const calls = await page.evaluate(() => window.calls);
  assert(await start.isVisible());
  assert(await pad.isHidden());
  await start.click();
  assert(await pad.evaluate(el=>document.activeElement===el));
  await page.keyboard.press('a');
  await page.keyboard.press('Control+ArrowLeft');
  await pad.dispatchEvent('keydown',{code:'ArrowUp'});
  assert.equal(await received.count(),0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await received.count(),1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowUp');
  assert.equal(await received.count(),1);
  for(const button of ['left','middle','right'])await pad.click({button});
  assert.equal(await received.count(),4);
  await pad.hover();
  await page.mouse.wheel(0,-80);
  await pad.locator('[data-input="wheel-up"][data-received]').waitFor();
  await page.mouse.wheel(0,80);
  await pad.locator('[data-input="wheel-down"][data-received]').waitFor();
  for(const arrow of ['ArrowUp','ArrowDown','ArrowRight'])await page.keyboard.press(arrow);
  assert.equal(await received.count(),9);
  assert.match(await page.locator('#peripheral-status').innerText(),/9/);
  assert(await page.locator('#workspace').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.locator('#peripheral-stop').click();
  assert.equal(await received.count(),0);
  assert(await pad.isHidden());
  await start.click();
  await page.keyboard.press('ArrowDown');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  assert(await pad.isHidden());
  assert.equal(await received.count(),0);
  await start.click();
  await page.keyboard.press('Escape');
  assert(await pad.isHidden());
  await start.click();
  await page.keyboard.press('ArrowLeft');
  await nav('overview').click();
  await nav(section).click();
  assert(await pad.isHidden());
  assert.equal(await received.count(),0);
  await start.click();
  await page.keyboard.press('ArrowRight');
  await page.evaluate(()=>Object.assign(window.fixture,{actor:'Other',accountGeneration:2}));
  await pad.waitFor({state:'hidden'});
  assert.equal(await received.count(),0);
  if(section==='devices'){
    await page.locator('#screen-chat').waitFor();
    calls.push(['chat-history',2,'online']);
    await nav(section).click();
  }
  await start.click();
  await page.keyboard.press('ArrowUp');
  assert.equal(await received.count(),1);
  assert.deepEqual(await page.evaluate(() => window.calls),calls);
}

async function checkRegistration(){
  const page=await openStation(false,1024,null);
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  await page.locator('#audit-sign-in').click();
  await page.locator('#register').click();
  const submit=page.locator('#login-button');
  const loading=page.locator('#documents-loading'),failure=page.locator('#documents-failure');
  const terms=page.locator('#terms-warning'),check=page.locator('#accept-terms');
  const switchTo=async language=>page.locator('#presentation-controls select').first().evaluate((el,value)=>{
    el.value=value;
    el.dispatchEvent(new Event('change'));
  },language);
  await loading.waitFor();
  assert(await submit.isDisabled());
  await page.locator('#login').fill('sample');
  await page.locator('#nickname').fill('Test');
  await page.locator('#password').fill('sample-only');
  // A stale request for the previous address must not override newer documents.
  await page.locator('#central').fill('https://next.test');
  await page.locator('#central').blur();
  assert.equal(await page.locator('#password').inputValue(),'');
  await page.locator('#password').fill('sample-only');
  await page.waitForFunction(()=>window.requests.length===2);
  await page.evaluate(()=>window.requests[1].reject(Error('private diagnostic')));
  await failure.waitFor();
  assert(await submit.isDisabled());
  assert(!(await page.locator('body').innerText()).includes('private diagnostic'));
  await page.locator('#documents-retry').click();
  await loading.waitFor();
  await page.evaluate(()=>window.requests[2].resolve({required:true,terms:{version:'2'},scopes:['avatar-desktop']}));
  await check.waitFor();
  await page.evaluate(()=>window.requests[0].reject(Error('old request')));
  assert(await failure.isHidden());
  assert(await submit.isEnabled());
  await submit.click();
  await terms.waitFor();
  assert.equal(await page.locator('#password').inputValue(),'sample-only');
  const scope=page.locator('#registration-scopes input');
  assert(!(await scope.isChecked()));
  await scope.check();
  for(const [language,pattern,permission] of [
    ['en',/terms of use/i,'Desktop avatar'],['zh-CN',/使用条款/,'桌面虚拟形象'],
    ['ko',/이용약관/,'데스크톱 아바타'],['ru',/условия использования/,'Аватар на рабочем столе']
  ]){
    await switchTo(language);
    assert.match(await terms.innerText(),pattern);
    assert.equal(await page.locator('#registration-scopes').innerText(),permission);
    assert(await scope.isChecked());
    for(const element of [failure,loading])assert.equal(/[а-я]/i.test(await element.textContent()),language==='ru');
  }
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='auth').length),0);
  await check.check();
  assert(await terms.isHidden());
  await submit.click();
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='auth').map(([,args])=>[args.central,args.termsVersion,args.register,args.enabledScopes])),
    [['https://next.test','2',true,['avatar-desktop']]]);
  assert.equal(await page.locator('#password').inputValue(),'');
  assert.equal(await page.locator('#nickname').inputValue(),'');
  assert.equal(await scope.count(),0);
  assert(await check.isHidden());
  assert(!(await check.isChecked()));
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit registration languages, retry, stale documents and explicit consent');
}

async function checkOwnerPanel(){
  const page=await openStation(false,1090);
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  const nav=name=>page.locator('.station-nav [data-screen="'+name+'"]');
  const field=id=>page.locator('#'+id);
  await field('chat-input').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.ownerCalls),[]);
  await nav('overview').click();
  await field('pc-cpu').getByText('25%').waitFor();
  assert.equal(await page.locator('#pc-ram strong').innerText(),'50%');
  assert.equal(await page.locator('#pc-disk strong').innerText(),'—');
  assert.equal(await field('owner-name').innerText(),'Owner');
  await field('profile-shortcut').click();
  const notices=field('message-notices');
  assert(await notices.isChecked());
  await notices.uncheck();
  await page.waitForFunction(()=>window.fixture.features.messageNotices===false);
  await notices.check();
  await page.waitForFunction(()=>window.fixture.features.messageNotices===true);
  const reveal=field('profile-reveal'),panel=field('profile-data'),nickname=field('profile-nickname');
  assert(await panel.isHidden());
  await reveal.evaluate(el=>el.click());
  assert.deepEqual(await page.evaluate(()=>window.ownerCalls.filter(([name])=>name==='owner-profile')),[]);
  await reveal.click();
  await panel.waitFor();
  assert.equal(await nickname.innerText(),'Sample');
  assert.equal(await field('profile-status').innerText(),'<img src=private>');
  assert.equal(await panel.locator('img').count(),0);
  await nav('overview').click();
  assert.equal(await nickname.textContent(),'');
  await field('vrm-shortcut').click();
  assert(await field('vrm-choose').isDisabled());
  await page.evaluate(()=>window.fixture.companionRunning=true);
  await page.waitForSelector('#vrm-choose:enabled');
  await field('vrm-choose').evaluate(el=>el.click());
  await field('vrm-choose').click();
  await field('vrm-scale').press('ArrowRight');
  await page.waitForFunction(()=>document.querySelector('#vrm-value').value==='105%');
  await field('vrm-reset').click();
  assert.equal(await field('vrm-value').innerText(),'100%');
  assert.deepEqual(await page.evaluate(()=>window.ownerCalls.filter(([name])=>name==='vrm-setting')),
    [['vrm-setting',1,'choose'],['vrm-setting',1,'scale',105],['vrm-setting',1,'reset']]);
  await nav('account').click();
  await page.evaluate(()=>window.deferProfile=true);
  await reveal.click();
  await page.waitForFunction(()=>!!window.finishProfile);
  await page.evaluate(()=>Object.assign(window.fixture,{actor:'Other',accountGeneration:2,orchestraOnline:false}));
  await field('chat-input').waitFor();
  assert.equal(await field('identity-name').textContent(),'Other');
  await nav('account').click();
  await page.evaluate(()=>window.finishProfile());
  assert(await reveal.isDisabled());
  assert(await panel.isHidden());
  assert.equal(await nickname.textContent(),'');
  await nav('overview').click();
  await field('pc-cpu').getByText('25%').waitFor();
  assert.equal(await field('owner-name').innerText(),'Other');
  assert.deepEqual(await page.evaluate(()=>window.ownerCalls.at(-1)),['pc-stats',2]);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit owner profile, offline metrics, late account response and VRM controls');
}

try {
  await checkOwnerPanel();
  await checkRegistration();
  await checkChatModes();
  await checkAuditLayout();
  await checkButtonGuide();
  await checkAssistantCommands();
  await checkDeviceTools();
  await checkAuditEnvironment();
  await checkAuditShortcuts();
  await checkHearing();
  await checkSpeechOutput();
  for (const isAgent of [false, true]) {
    for (const width of [395, 680, 1100]) {
      const page = await openStation(isAgent, width);
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(origin + '/station/index.html');
      const role = isAgent ? 'agent' : 'audit';
      await page.waitForSelector('body[data-product="' + role + '"]');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const nav = screen => page.locator('.station-nav [data-screen="' + screen + '"]');
      assert(await page.locator('#knowledge').evaluate(el=>el.hidden));
      assert(await page.locator('#knowledge-jump').isHidden());
      assert(await page.locator('#decisions').isHidden());
      await page.evaluate(()=>window.fixture.knowledgeReady=true);
      if (isAgent) {
        assert(await page.locator('#audit-environment').isHidden());
        assert.deepEqual(await page.evaluate(()=>window.deviceReads),[]);
        assert.equal(await page.evaluate(()=>window.environmentChecks??0),0);
        assert(await page.locator('#join-form').isVisible());
        assert.equal(await page.locator('#check-profile').innerText(),'Unassigned');
        assert.equal(await page.locator('#check-account').innerText(),'Signed in');
        assert.match(await page.locator('#current').innerText(),/Linux.*requires Windows/);
        assert(await page.locator('#automation').isHidden());
        if(width===395){
          await page.evaluate(()=>Object.assign(window.fixture,{hasInvitation:true,invitationExpired:true}));
          await page.locator('#check-profile').getByText('Expired').waitFor();
          assert.match(await page.locator('#agent-step').innerText(),/new Local invitation/);
        }
        assert(await page.locator('#downloads-card').isHidden());
        assert(await page.locator('#start').isDisabled());
        assert(await page.locator('#personal-assistant').isHidden());
        assert(await page.locator('#audit-quick').isHidden());
        assert(await nav('chat').isHidden());
        assert(await page.locator('#decisions').isHidden());
        assert.deepEqual(await page.evaluate(()=>window.journalCalls),[]);
        await page.evaluate(() => Object.assign(window.fixture, {
          node: {id:'site-pc1',name: 'Station', kind: 'agent', url: 'https://local.test'},
          downloadNames:{cs2:['Club Name'],dota2:[]},
          clubAvailable:true,clubSource:'local',online:true,running:true,
          beacon:'Local: diagnostic-secret /home/example/file.txt'
        }));
        await page.locator('#device-card.local-available').waitFor();
        assert(await page.locator('#join-form').isHidden());
        assert(await page.locator('#stop').isEnabled());
        const panel=page.locator('#device-card');
        assert.match(await page.locator('#current').innerText(),/Station.*Linux/);
        assert.doesNotMatch(await panel.innerText(),/diagnostic-secret|local\.test|home\/example/);
        assert.equal(await page.locator('#check-network').innerText(),'Via Local');
        assert.equal(await page.locator('#check-service').innerText(),'Running');
        assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
        if(width===1100){
          await page.evaluate(()=>Object.assign(window.fixture,{clubSource:'global'}));
          await page.locator('#check-network').getByText('Via Global').waitFor();
          assert.match(await page.locator('#agent-step').innerText(),/Check the connection to Local/);
          assert.equal(await page.locator('#club-parent').innerText(),'Global');
          assert(!await panel.evaluate(el=>el.classList.contains('local-available')));
          await page.evaluate(()=>Object.assign(window.fixture,{clubSource:null}));
          await page.locator('#check-network').getByText('Connected').waitFor();
          assert.equal(await page.locator('#club-parent').innerText(),'Club');
          await page.evaluate(()=>Object.assign(window.fixture,{clubAvailable:false}));
          await page.locator('#check-network').getByText('No response').waitFor();
          assert.equal(await page.locator('#check-service').innerText(),'Running');
          assert(await page.locator('#downloads-card').evaluate(el=>el.hidden));
          await page.evaluate(()=>Object.assign(window.fixture,{online:false,agentPaused:true,running:false,clubAvailable:true,clubSource:'local'}));
          await page.locator('#check-service').getByText('Paused').waitFor();
          assert.equal(await page.locator('#check-network').innerText(),'Not checked');
          assert(await page.locator('#start').isEnabled());
          await page.evaluate(()=>Object.assign(window.fixture,{online:true,agentPaused:false,running:true,platform:'win32'}));
          await page.locator('#check-network').getByText('Via Local').waitFor();
          assert.match(await page.locator('#current').innerText(),/Windows.*record scenarios/);
          assert(!await page.locator('#automation').evaluate(el=>el.hidden));
        }
      } else {
        assert(await page.locator('#device-card').isHidden());
        assert.equal(await nav('chat').getAttribute('aria-current'),'page');
        assert(await page.locator('#screen-chat').isVisible());
        await nav('overview').click();
        await page.locator('#personal-assistant').click();
        await page.emulateMedia({reducedMotion:'reduce'});
        const jump = page.locator('#knowledge-jump');
        if(width===395){
          // Check before hover, fill or focus can scroll the composer into view.
          await page.setViewportSize({width:380,height:520});
          await jump.waitFor();
          await page.locator('#chat-send').waitFor();
          const positions=await page.evaluate(()=>['#knowledge-jump','#chat-history','#chat-input','#chat-send'].map(selector=>{
            const {left,right,top,bottom}=document.querySelector(selector).getBoundingClientRect();
            return {left,right,top,bottom};
          }));
          for(const rect of positions){
            assert(rect.top>=0&&rect.bottom<=520&&rect.left>=0&&rect.right<=380,JSON.stringify(rect));
          }
          assert(positions[1].bottom<=positions[2].top && positions[2].bottom<=positions[3].top);
          await page.setViewportSize({width,height:800});
        }
        await jump.hover();
        assert.equal(await jump.evaluate(el=>getComputedStyle(el).translate),'none');
        assert.equal(await jump.innerText(),'Assistant memory');
        await jump.click();
        assert(await page.locator('#knowledge [data-op=select]').evaluate(el=>el===document.activeElement));
        await page.keyboard.press('Enter');
        await page.locator('#knowledge-query').waitFor();
        await jump.click();
        assert(await page.locator('#knowledge-query').evaluate(el=>el===document.activeElement));
        await page.locator('#knowledge-query').fill('private question');
        assert(await page.locator('#decisions').isVisible());
        await page.locator('#chat-history [data-op=draft]').click();
        assert.equal(await page.locator('#decisions-text').inputValue(),'<img src=x>');
        assert.equal(await page.locator('#decisions img').count(),0);
        await page.locator('#decisions-text').fill('unsaved draft');
        await page.waitForFunction(()=>window.journalCalls.length===1);
        assert.deepEqual(await page.evaluate(()=>window.journalCalls),[{op:'list',generation:1}]);
        await page.evaluate(()=>window.fixture.knowledgeReady=false);
        await page.locator('#knowledge').waitFor({state:'hidden'});
        assert.equal(await page.locator('#knowledge-query').inputValue(), '');
        assert(await page.locator('#decisions').isHidden());
        assert.equal(await page.locator('#decisions-text').inputValue(),'');
        assert.equal(await page.locator('#chat-history [data-op=draft]:visible').count(),0);
        const log = page.locator('#chat-history');
        await log.locator('article').waitFor();
        assert.match(await log.innerText(), /<img src=x>/);
        assert.equal(await log.locator('img').count(), 0);
        const draft = page.locator('#chat-input');
        await draft.fill('hello');
        await draft.press('Enter');
        await log.getByText('Reply').waitFor();
        assert.equal(await draft.inputValue(), '');
        await page.locator('#chat-clear').click();
        assert(await page.locator('#chat-confirm-journal').isVisible());
        await page.locator('#chat-cancel').click();
        assert.equal(await log.locator('article').count(), 3);
        await page.locator('#chat-clear').click();
        await page.locator('#chat-delete').click();
        await log.locator('article').first().waitFor({state:'detached'});
        await draft.fill('private');
        assert(await page.locator('#workspace').evaluate(el=>el.scrollWidth<=el.clientWidth));
        await nav('overview').click();
        await page.locator('#audit-companion').click();
        // The initial shared chat and the explicit return from Overview must each load history once.
        assert.deepEqual(await page.evaluate(() => window.calls), [
          ['chat-history',1,'online'], ['chat-history',1,'online'],
          ['chat-send','hello',1,'online'], ['chat-clear',1,'online'], ['companion','audit']
        ]);
        await page.evaluate(() => Object.assign(window.fixture, {personalOnline: false, personalRunning: false}));
        await page.locator('#avatar-hint').waitFor();
        assert(await page.locator('#audit-companion').isDisabled());
        assert(await page.locator('#home').isEnabled());
      }
      assert(await page.locator('#knowledge').evaluate(el=>el.hidden));
      assert(await page.locator('#knowledge-jump').isHidden());
      await nav('appearance').click();
      assert.equal(await nav('appearance').getAttribute('aria-current'), 'page');
      assert(await nav('appearance').evaluate(el => el.classList.contains('active')));
      assert(await page.locator('#design').isVisible());
      await nav('tools').click();
      assert.equal(await page.locator('#personal-diagnostics').isVisible(), !isAgent);
      assert(await page.locator('#device-tools').isHidden());
      assert.equal(await nav('devices').isVisible(),!isAgent);
      assert.equal(await nav('character').isVisible(),!isAgent);
      assert.equal(await page.title(),(isAgent?'AgentDesktop':'AuditDesktop')+' · MysticEgo');
      assert.equal(await page.locator('#downloads-card').isVisible(),isAgent);
      if(isAgent){
        const calls=await page.evaluate(()=>window.calls);
        const [dialog]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#downloads-pick').click()]);
        await dialog.setFiles(['Club_Name.exe','ClubName10.exe','private.txt'].map(name=>({
          name,mimeType:'application/octet-stream',buffer:Buffer.from('test')})));
        assert.equal(await page.locator('#downloads-list li').count(),1);
        assert.match(await page.locator('#downloads-list').innerText(),/Club_Name.exe · CS2/);
        assert.equal(await page.locator('#downloads-input').evaluate(el=>el.files.length),0);
        assert.deepEqual(await page.evaluate(()=>window.calls),calls);
        await nav('overview').click();
        assert.equal(await page.locator('#downloads-list li').count(),0);
        await nav('tools').click();
      }else{
        await nav('character').click();
        assert(await page.locator('#character-wave').isVisible());
        assert(await page.locator('#character-dance').isVisible());
        await nav('devices').click();
        assert(await page.locator('#device-tools').isVisible());
      }
      await checkPeripherals(page,nav,isAgent?'tools':'devices');
      await page.evaluate(() => Object.assign(window.fixture, {actor: null, accountGeneration: 3}));
      await nav('tools').waitFor({state: 'hidden'});
      assert(await nav('devices').isHidden());
      assert(await nav('character').isHidden());
      assert(await page.locator('#peripherals').isHidden());
      assert.equal(await page.locator('#peripheral-pad [data-received]').count(),0);
      assert.equal(await nav('overview').getAttribute('aria-current'), 'page');
      assert(await page.locator('#audit-companion').isHidden());
      assert(await page.locator('#audit-quick').isHidden());
      assert(await nav('chat').isHidden());
      assert.equal(await page.locator('#chat-input').inputValue(), '');
      assert.equal(await page.locator('#chat-history article').count(), 0);
      if(isAgent){
        assert(await page.locator('#agent-sign-in').isVisible());
        await page.locator('#agent-sign-in').click();
      }else await nav('account').click();
      assert(await page.locator('#login-form').isVisible());
      assert.equal(await page.locator('#portal-lan').count(),0);
      assert(await page.locator('#local-presence').isHidden());
      if(!isAgent){
        const central=await page.locator('#central').inputValue();
        await page.evaluate(()=>{window.fixture.nearbyLocal=true});
        await page.locator('#local-presence').waitFor();
        assert.match(await page.locator('#local-presence').innerText(),/MysticEgo/);
        assert.equal(await page.locator('#central').inputValue(),central);
        await page.evaluate(()=>{window.fixture.nearbyLocal=false});
        await page.locator('#local-presence').waitFor({state:'hidden'});
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS ' + role + ' launcher at ' + width + 'px');
    }
  }
} finally {
  await browser.close();
}

async function checkSpeechOutput(){
  const page=await openStation(false,395);
  page.setDefaultTimeout(7500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(()=>{
    window.voiced=[];
    window.testAudio={system:true,playbackTicket:17};
    window.gates=[];
    const speech=Object.assign(new EventTarget(),{
      getVoices:()=>[{name:'Remote',lang:'en',localService:false},{name:'Local',lang:'en',localService:true}],
      speak:item=>{
        window.voiced.push([item.text,item.voice.name]);
        item.onstart();
        item.onboundary({name:'word',charIndex:0});
        item.onend();
      },
      cancel:()=>{}
    });
    Object.defineProperty(window,'speechSynthesis',{value:speech});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {constructor(text){this.text=text}}});
    window.addEventListener('audit-speaking',event=>window.gates.push(event.detail));
  });
  await page.goto(origin+'/station/index.html');
  await page.locator('#screen-chat').waitFor();
  await page.locator('#voice-output summary').click();
  const mode=page.locator('#voice-mode'),toggle=page.locator('#voice-toggle');
  const prompt=page.locator('#chat-input');
  await page.waitForFunction(()=>!document.querySelector('#voice-mode [value=local]').disabled);
  assert(await page.locator('#voice-output').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await mode.inputValue(),'system');
  await toggle.click();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('audit-reply',{detail:{text:'Stale',generation:0}})));
  await prompt.fill('hello');
  await prompt.press('Enter');
  await page.waitForFunction(()=>window.voiced.length);
  assert.deepEqual(await page.evaluate(()=>window.voiced),[['Reply','Local']]);
  assert.deepEqual(await page.evaluate(()=>window.gates),[true,false]);
  await toggle.click();
  await page.evaluate(()=>{window.testAudio=null});
  await mode.selectOption('orchestra');
  await toggle.click();
  await prompt.fill('second');
  await prompt.press('Enter');
  await page.waitForFunction(()=>window.calls.filter(([m])=>m==='tts-disable').length===2);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m.startsWith('tts-'))),
    [['tts-options',1],['tts-enable','system',1],['tts-speak',1],
      ['tts-frame',1,17,10,3],['tts-frame',1,17,-1,0],['tts-disable',1],
      ['tts-enable','orchestra',1],['tts-speak',1],['tts-disable',1]]);
  // A short PCM silence exercises the blob playback path under the real CSP.
  await page.evaluate(()=>{
    const bytes=new Uint8Array(844);
    const view=new DataView(bytes.buffer);
    for(const [offset,label] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])bytes.set(new TextEncoder().encode(label),offset);
    for(const [offset,value] of [[4,836],[16,16],[24,8000],[28,16000],[40,800]])view.setUint32(offset,value,true);
    for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(offset,value,true);
    window.testAudio={mime:'audio/wav',bytes};
  });
  await mode.selectOption('local');
  await toggle.click();
  await prompt.fill('third');
  await prompt.press('Enter');
  await page.waitForFunction(()=>window.gates.length===6);
  assert.deepEqual(await page.evaluate(()=>window.gates),[true,false,true,false,true,false]);
  assert(await mode.isDisabled());
  await page.locator('.station-nav [data-screen=overview]').click();
  assert.equal(await page.evaluate(()=>window.calls.filter(([m])=>m==='tts-disable').length),3);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Audit speech output with local-only voice, unavailable package and WAV playback');
}
