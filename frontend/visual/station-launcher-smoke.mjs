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
      if (method === 'presentation') return {language: 'en', theme: 'dark', interfaceStyle: 'simplified'};
      window.calls.push([method, ...args]);
      if (method === 'chat-history') return [{id:'0',role:'assistant',at:'2026-03-01T10:12:00Z',text:'<img src=x>'}];
      if (method === 'chat-send') return [
        {id:'1',role:'user',at:'2026-03-01T10:12:01Z',text:args[0]},
        {id:'2',role:'assistant',at:'2026-03-01T10:12:02Z',text:'Reply'}
      ];
      if (method === 'chat-clear') return [];
    }});
  }, isAgent);
  return page;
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
        assert(await page.locator('#downloads-card').isHidden());
        assert(await page.locator('#start').isDisabled());
        assert(await page.locator('#personal-assistant').isHidden());
        assert(await nav('chat').isHidden());
        await page.evaluate(() => Object.assign(window.fixture, {
          node: {id:'site-pc1',name: 'Station', kind: 'agent', url: 'https://local.test'},
          downloadNames:{cs2:['Club Name'],dota2:[]},
          clubAvailable: true, online: true, running: true
        }));
        await page.locator('#device-card.local-available').waitFor();
        assert(await page.locator('#join-form').isHidden());
        assert(await page.locator('#stop').isEnabled());
      } else {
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
      assert(await nav('chat').isHidden());
      assert.equal(await page.locator('#chat-input').inputValue(), '');
      assert.equal(await page.locator('#chat-history article').count(), 0);
      await nav('account').click();
      assert(await page.locator('#login-form').isVisible());
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS ' + role + ' launcher at ' + width + 'px');
    }
  }
} finally {
  await browser.close();
}
