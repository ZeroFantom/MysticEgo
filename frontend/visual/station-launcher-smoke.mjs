import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {chromium} from 'playwright';

const desktop = new URL('../../desktop/', import.meta.url);
const types = {'.mjs':'text/javascript','.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png'};
const origin = 'http://station.test';
const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});

async function openStation(isAgent, width) {
  const page = await browser.newPage({viewport: {width, height: 800}});
  await page.route(origin + '/**', async route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!/^(station|control)\/(appearance-art\/)?[\w.-]+$/.test(path) || !types[extname(path)]) {
      return route.abort();
    }
    await route.fulfill({contentType: types[extname(path)], body: await readFile(new URL(path, desktop))});
  });
  await page.addInitScript(agent => {
    window.fixture = {
      isAgent: agent, actor: 'Owner', node: null, platform: 'linux', clubAvailable: false,
      online: false, running: false, personalOnline: !agent, personalRunning: !agent,
      central: 'https://orchestra.test', accountGeneration: 1, globals: [], logs: [], features: {apps: {}}
    };
    window.calls = [];
    window.station = new Proxy({}, {get: (_, method) => async (...args) => {
      if (method === 'snapshot') return window.fixture;
      if(method==='assistant-current')return !agent&&!!window.fixture.actor&&args[0]===window.fixture.accountGeneration&&window.allowAim!==false;
      if(method==='avatar-command'&&args.length===4)window.aimStart=performance.now();
      if (method === 'presentation') return {language: 'en', theme: 'dark', interfaceStyle: 'simplified'};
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
      if(method==='tts-options')return {orchestra:window.fixture.central,local:true,cloud:null};
      if(method==='tts-enable')return true;
      if(method==='tts-speak')return window.testAudio??{error:'package-empty'};
      if (method === 'chat-history') return [{id:'0',role:'assistant',at:'2026-03-01T10:12:00Z',text:window.historyText??'<img src=x>'}];
      if (method === 'chat-send') return [
        {id:'1',role:'user',at:'2026-03-01T10:12:01Z',text:args[0]},
        {id:'2',role:'assistant',at:'2026-03-01T10:12:02Z',text:window.replyText??'Reply'}
      ];
      if (method === 'chat-clear') return [];
    }});
  }, isAgent);
  return page;
}

async function checkAuditShortcuts() {
  const page=await openStation(false,1100);
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  const quick=page.locator('#audit-quick');
  await quick.waitFor();
  assert.equal(await quick.locator('button').count(),4);
  const languages=[['en','Microphone'],['zh-CN','麦克风'],['ko','마이크'],['ru','Микрофон']];
  for(const [language,label] of languages){
    await page.locator('#presentation-controls select').first().evaluate((el,value)=>{
      el.value=value;
      el.dispatchEvent(new Event('change'));
    },language);
    assert.equal(await quick.locator('#quick-hearing strong').innerText(),label);
    await page.waitForFunction(()=>document.querySelector('#screen-title').textContent===
      document.querySelector('.station-nav [aria-current] span:last-child').textContent);
    for(const width of [395,680,1100]){
      await page.setViewportSize({width,height:800});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert(await quick.evaluate(el=>[el,...el.children].every(item=>item.scrollWidth<=item.clientWidth)));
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

async function checkButtonGuide(){
  const page=await openStation(false,1100);
  page.setDefaultTimeout(5500);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/station/index.html');
  await page.evaluate(()=>{window.historyText='Добрый день!'});
  await page.locator('#presentation-controls select').first().evaluate(el=>{
    el.value='ru';el.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='В сети');
  await page.locator('#personal-assistant').click();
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
  await page.goto(origin+'/station/index.html');
  await page.evaluate(()=>{
    window.historyText='открой журнал';
    window.replyText='запусти приложение music';
    window.replies=window.stops=0;
    window.addEventListener('audit-reply',()=>window.replies++);
    window.addEventListener('audit-speech-stop',()=>window.stops++);
  });
  const chat=page.locator('#screen-chat'),input=page.locator('#chat-input'),feedback=page.locator('#chat-feedback');
  const log=page.locator('#chat-history');
  const send=async value=>{await input.fill(value);await input.press('Enter')};
  await page.locator('#personal-assistant').click();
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
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='Ожидание подключения');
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
  await page.locator('#personal-assistant').click();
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
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='chat-send')),[['chat-send','Как дела?',1]]);
  assert.equal(await page.locator('#chat-input').inputValue(),'keep this draft');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(([m])=>m==='hearing-start').at(-1)),['hearing-start',1,true,false]);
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

async function checkPeripherals(page,nav){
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
  await nav('tools').click();
  assert(await pad.isHidden());
  assert.equal(await received.count(),0);
  await start.click();
  await page.keyboard.press('ArrowRight');
  await page.evaluate(()=>Object.assign(window.fixture,{actor:'Other',accountGeneration:2}));
  await pad.waitFor({state:'hidden'});
  assert.equal(await received.count(),0);
  await start.click();
  await page.keyboard.press('ArrowUp');
  assert.equal(await received.count(),1);
  assert.deepEqual(await page.evaluate(() => window.calls),calls);
}

try {
  await checkButtonGuide();
  await checkAssistantCommands();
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
      if (isAgent) {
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
        await page.locator('#personal-assistant').click();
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
        await page.locator('#chat-cancel').click();
        assert.equal(await log.locator('article').count(), 3);
        await page.locator('#chat-clear').click();
        await page.locator('#chat-delete').click();
        await log.locator('article').first().waitFor({state:'detached'});
        await draft.fill('private');
        assert(await page.locator('#workspace').evaluate(el=>el.scrollWidth<=el.clientWidth));
        await nav('overview').click();
        await page.locator('#audit-companion').click();
        assert.deepEqual(await page.evaluate(() => window.calls), [['chat-history',1], ['chat-send','hello',1], ['chat-clear',1], ['companion','audit']]);
        await page.evaluate(() => Object.assign(window.fixture, {personalOnline: false, personalRunning: false}));
        await page.locator('#avatar-hint').waitFor();
        assert(await page.locator('#audit-companion').isDisabled());
        assert(await page.locator('#home').isEnabled());
      }
      await nav('appearance').click();
      assert.equal(await nav('appearance').getAttribute('aria-current'), 'page');
      assert(await nav('appearance').evaluate(el => el.classList.contains('active')));
      assert(await page.locator('#design').isVisible());
      await nav('tools').click();
      assert.equal(await page.locator('#personal-diagnostics').isVisible(), !isAgent);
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
      }
      await checkPeripherals(page,nav);
      await page.evaluate(() => Object.assign(window.fixture, {actor: null, accountGeneration: 3}));
      await nav('tools').waitFor({state: 'hidden'});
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
  await page.locator('#personal-assistant').click();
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
