// AuditDesktop decisions panel, real DOM and synthetic IPC. No real account or files.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const resources = new Map();
for (const path of ['control/style.css', 'station/station.css',
  'station/knowledge/decisions-view.css', 'station/knowledge/decisions-view.js']) {
  resources.set('/' + path, await readFile(new URL('../../desktop/' + path, import.meta.url), 'utf8'));
}
resources.set('/fixture.js', `
  import {mountDecisions} from './station/knowledge/decisions-view.js';
  window.calls = [];
  window.reply = {ok:true, entries:[]};
  const api = {async decisions(payload) {
    calls.push(structuredClone(payload));
    if (reply === null) return new Promise(resolve => { window.finish = resolve; });
    return structuredClone(reply);
  }};
  window.panel = mountDecisions(document.getElementById('decisions'), api);
`);

const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin === 'https://decisions.invalid') {
      if (pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',body:`
        <!doctype html><html data-theme="dark" data-interface="simplified">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'">
        <link rel="stylesheet" href="/control/style.css">
        <link rel="stylesheet" href="/station/station.css">
        <link rel="stylesheet" href="/station/knowledge/decisions-view.css">
        <main><section id="chat"></section><section id="decisions" hidden></section></main>
        <script type="module" src="/fixture.js"></script></html>`});
      if (resources.has(pathname)) return route.fulfill({
        contentType:pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body:resources.get(pathname)
      });
    }
    external.push(pathname);
    return route.abort();
  });
  await page.goto('https://decisions.invalid/');
  const host = page.locator('#decisions'), menu = host.locator('details > summary').first();
  const text = host.locator('#decisions-text'), days = host.locator('#decisions-days');
  const query = host.locator('#decisions-query'), role = host.locator('#decisions-role');
  const entries = host.locator('.decisions-entry:visible'), status = host.getByRole('status');
  const op = key => host.locator('[data-op="' + key + '"]');
  const vault = op('obsidian');
  const prompt = host.locator('#decisions-confirm-message');
  const draft = page.locator('#chat [data-op="draft"]');
  const update = (language='ru', generation=7, visible=true) =>
    page.evaluate(state=>{ panel.update(state); }, {language,generation,visible});
  const reply = result => page.evaluate(value=>{ window.reply=value; }, result);
  const calls = () => page.evaluate(()=>window.calls);
  const attach = messages => page.evaluate(messages=>{
    const chat = document.getElementById('chat');
    chat.replaceChildren();
    for (const message of messages) {
      const article = document.createElement('article');
      article.textContent = message.text;
      chat.append(article);
      panel.attach(article, message);
    }
  }, messages);
  const now = Date.now(), at = new Date(now - 60000).toISOString();
  const user = {id:'fb486359-e8b7-4bb5-b0e6-408b72be9217', role:'user', at, text:'Встреча в среду'};
  const assistant = {id:'3d440c8b-b26c-459d-8835-312f396a7823', role:'assistant', at, text:'План <img src=x>'};
  const entry = (message, text, days, version, entryId) => ({
    entryId,
    sourceId:message.id, role:message.role, sourceAt:message.at, text, version,
    updatedAt:new Date(now).toISOString(), expiresAt:new Date(now + days*86400000).toISOString()
  });
  const first = entry(user, 'Встреча в четверг', 30, 1, 'f961374f-cc4d-45d7-bfe5-a75d742cacf1');
  const second = entry(assistant, assistant.text, 7, 1, 'df46a5a1-0e91-4237-81f1-37a501aec898');
  const edited = entry(user, 'Перенести ' + 'W'.repeat(1990), 1, 2, first.entryId);

  // Rendering a conversation, opening a draft and cancelling must not persist anything.
  assert(!await host.isVisible());
  await update();
  await attach([user,assistant]);
  assert(await menu.isVisible());
  assert.equal(await draft.count(), 2);
  assert.deepEqual(await calls(), []);
  await draft.first().focus();
  await page.keyboard.press('Enter');
  await text.waitFor();
  assert(await vault.isDisabled());
  assert.equal(await text.inputValue(), user.text);
  assert.equal(await days.inputValue(), '7');
  assert.equal(await text.getAttribute('maxlength'), '2000');
  await text.fill('   ');
  assert(await op('save').isDisabled());
  await text.fill('Не сохранять');
  await op('cancel').click();
  assert(!await text.isVisible());
  assert.deepEqual(await calls(), [{op:'list',generation:7}]);

  // An empty journal can start a vault, but opening the panel never does so.
  await vault.focus();
  await page.keyboard.press('Enter');
  assert.match(await prompt.innerText(), /0/);
  assert.match(await prompt.innerText(), /Markdown/);
  assert(await op('dismiss').evaluate(el=>el === document.activeElement));
  await page.keyboard.press('Escape');
  assert(await vault.evaluate(el=>el === document.activeElement));
  assert.equal((await calls()).length, 1);
  await reply({ok:true,entries:[],opened:'folder'});
  await vault.click();
  await op('confirm').click();
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'obsidian',language:'ru',versions:[]});
  assert.match(await status.innerText(), /Obsidian/);
  assert.match(await status.innerText(), /Audit/);
  await reply({ok:true,entries:[],opened:'choose'});
  await vault.click();
  await op('confirm').click();
  assert.match(await status.innerText(), /выбор хранилища/);

  await draft.first().click();
  assert.equal(await text.inputValue(), user.text);
  await text.fill(first.text);
  await days.selectOption('30');
  await reply({ok:true,entries:[first]});
  await op('save').click();
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'save',sourceId:user.id,text:first.text,days:30});
  assert.match(await entries.innerText(), /Встреча в четверг/);
  await draft.last().click();
  assert.equal(await text.inputValue(), assistant.text);
  await reply({ok:true,entries:[second,first]});
  await op('save').click();
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'save',sourceId:assistant.id,text:assistant.text,days:7});
  assert.equal(await entries.count(), 2);
  assert.equal(await host.locator('img,script,a').count(), 0);
  assert(!(await host.innerHTML()).includes(user.id));
  assert(!(await host.innerHTML()).includes(first.entryId));

  // Search and role filters work on the local copy. Edits carry the displayed version.
  const before = (await calls()).length;
  await role.selectOption('assistant');
  assert.match(await entries.innerText(), /План <img src=x>/);
  await query.fill('Встреча');
  assert.equal(await entries.count(), 0);
  await role.selectOption('all');
  assert.equal(await entries.locator('[data-role="user"]').count(), 1);
  await query.fill('');
  const userEntry = entries.filter({has:page.locator('[data-role="user"]')});
  await userEntry.locator('[data-op="edit"]').click();
  assert.equal(await text.inputValue(), first.text);
  await text.fill(edited.text);
  await days.selectOption('1');
  assert.equal((await calls()).length, before);
  await reply({ok:true,entries:[second,edited]});
  await op('save').click();
  assert.deepEqual((await calls()).at(-1),
    {generation:7,op:'edit',sourceId:user.id,entryId:first.entryId,version:first.version,text:edited.text,days:1});
  assert((await userEntry.innerText()).includes(edited.text));
  assert.equal(await userEntry.locator('.decisions-version').innerText(), 'Версия 2');
  assert.deepEqual(await userEntry.locator('time').evaluateAll(nodes=>nodes.map(el=>el.dateTime)),
    [edited.updatedAt,edited.expiresAt]);

  const headings = {ru:'Журнал решений', en:'Decision journal', 'zh-CN':'决策日志', ko:'결정 기록'};
  const labels = new Set();
  for (const [language, heading] of Object.entries(headings)) {
    await update(language);
    assert.equal(await menu.innerText(), heading);
    assert.equal(await host.getAttribute('lang'), language);
    for (const button of [menu, vault, draft.first(), op('refresh'), op('edit').first(),
      op('export').first(), op('delete').first(), op('clear')]) {
      const label = (await button.innerText()).trim();
      assert(label && !labels.has(label), language + ' ' + label);
      labels.add(label);
    }
    assert.equal(await entries.count(), 2);
    await vault.click();
    assert.match(await prompt.innerText(), /2/);
    assert.match(await prompt.innerText(), /Markdown/);
    assert.equal(await op('confirm').getAttribute('aria-describedby'), 'decisions-confirm-message');
    assert(await query.isDisabled());
    for (const theme of ['light','dark']) {
      await page.evaluate(value=>document.documentElement.dataset.theme=value, theme);
      for (const width of [320,390,768,1440]) {
        await page.setViewportSize({width,height:800});
        const overflow = await host.evaluate(root=>{
          const nodes = [document.documentElement, root, ...document.querySelectorAll(
            '#chat button, #decisions :is(p,button,details,summary,label,select,.decisions-entry)')];
          return nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.tagName + '.' + el.className);
        });
        assert.deepEqual(overflow, [], language + ' ' + theme + ' ' + width);
      }
    }
    await op('dismiss').click();
  }
  await update();
  assert.equal((await calls()).length, before+1);

  // Filters must never silently narrow or expand consent. Include versions only.
  await query.fill('Перенести');
  assert.equal(await entries.count(), 1);
  await vault.click();
  assert.match(await prompt.innerText(), /фильтр/i);
  assert.match(await prompt.innerText(), /шифрован/i);
  assert.equal((await calls()).length, before+1);
  await reply({ok:true,entries:[second,edited],opened:'requested'});
  await op('confirm').click();
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'obsidian',language:'ru',
    versions:[second,edited].map(({entryId,version})=>({entryId,version}))});
  assert.match(await status.innerText(), /Obsidian/);
  assert.equal(await query.inputValue(), 'Перенести');
  await query.fill('');
  await update('ko');
  await reply({ok:false,code:'cancelled'});
  await vault.click();
  await op('confirm').click();
  assert.equal((await calls()).at(-1).language, 'ko');
  assert(!await status.isVisible());
  await update();
  await reply({ok:true,entries:[second,edited],opened:'saved'});
  await vault.click();
  await op('confirm').click();
  assert.match(await status.innerText(), /папк/i);
  await reply({ok:false,code:'stale'});
  await vault.click();
  await op('confirm').click();
  assert(await vault.isDisabled());
  await reply({ok:true,entries:[second,edited]});
  await op('refresh').click();
  assert(await vault.isEnabled());

  // Both export and deletion need a second click. Never send text again during these actions.
  for (const action of ['export','delete']) {
    const button = userEntry.locator('[data-op="' + action + '"]');
    const count = (await calls()).length;
    await button.click();
    assert(await op('dismiss').evaluate(el=>el === document.activeElement));
    if (action === 'export') assert.match(await host.locator('#decisions-confirm-message').innerText(), /JSON/);
    await op('dismiss').click();
    assert.equal(await entries.count(), 2);
    await button.click();
    assert.equal((await calls()).length, count);
    await reply({ok:true,entries:action==='delete' ? [second] : [second,edited]});
    await op('confirm').click();
    assert.deepEqual((await calls()).slice(count),
      [{op:action,generation:7,sourceId:user.id,entryId:edited.entryId,version:edited.version}]);
    assert.equal(await entries.count(), action==='delete' ? 1 : 2);
  }

  // Recreating a decision from the same message can restart version numbers.
  // An old mutation is rejected, and a fresh export must use the new entry ID.
  await reply({ok:false,code:'stale'});
  await op('delete').click();
  await op('confirm').click();
  assert.equal(await entries.count(), 0);
  assert.match(await status.innerText(), /Обновите журнал/);
  const replacement = {...second, entryId:'cfa847da-0ca5-4140-a58d-6d5035f7c324'};
  await reply({ok:true,entries:[replacement]});
  await op('refresh').click();
  await op('export').click();
  await reply({ok:false,code:'cancelled'});
  await op('confirm').click();
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'export',sourceId:assistant.id,
    entryId:replacement.entryId,version:second.version});
  assert.equal(await entries.count(), 1);
  assert(!await status.isVisible());

  const clean = async () => {
    assert.equal(await host.locator('.decisions-entry').count(), 0);
    assert.equal(await text.inputValue(), '');
    assert.equal(await query.inputValue(), '');
    assert.equal(await role.inputValue(), 'all');
    assert(!(await host.textContent()).includes(assistant.text));
    assert(!await menu.evaluate(el=>el.parentElement.open));
  };
  await query.fill('План');
  await role.selectOption('assistant');
  await op('edit').click();
  await text.fill('Черновик предыдущего диалога');
  await page.evaluate(()=>panel.cleared());
  await clean();
  assert.equal(await draft.count(), 0);

  // A late list must not repopulate the panel of the next account.
  await reply(null);
  await menu.click();
  await page.waitForFunction(()=>typeof window.finish==='function');
  assert(await vault.isDisabled());
  assert.deepEqual((await calls()).at(-1), {generation:7,op:'list'});
  await update('ru',8);
  await clean();
  await reply({ok:true,entries:[]});
  await menu.click();
  await page.waitForFunction(()=>window.calls.at(-1)?.generation===8);
  await page.evaluate(entries=>{finish({ok:true,entries}); delete window.finish;}, [second,edited]);
  assert.equal(await host.locator('.decisions-entry').count(), 0);
  assert.deepEqual((await calls()).at(-1), {generation:8,op:'list'});

  // A locked wallet hides cached rows, but must not destroy the user's edits.
  await reply({ok:true,entries:[first]});
  await op('refresh').click();
  await op('edit').click();
  await text.fill('Исправление при блокировке');
  await days.selectOption('1');
  await reply({ok:false,code:'storage'});
  await op('save').click();
  assert.equal(await entries.count(), 0);
  assert.equal(await text.inputValue(), 'Исправление при блокировке');
  assert.equal(await days.inputValue(), '1');
  await reply({ok:true,entries:[edited]});
  await op('save').click();
  assert.deepEqual((await calls()).at(-1), {generation:8,op:'edit',sourceId:user.id,
    entryId:first.entryId,version:1,text:'Исправление при блокировке',days:1});
  assert.equal(await text.inputValue(), '');

  // Expiry while the machine was asleep invalidates an open editor, without IPC.
  for (const locked of [false,true]) {
    await reply({ok:true,entries:[edited]});
    await op('refresh').click();
    await op('edit').click();
    assert.equal(await text.inputValue(), edited.text);
    if (locked) {
      await reply({ok:false,code:'storage'});
      await op('save').click();
      assert.equal(await text.inputValue(), edited.text);
    }
    const started = (await calls()).length;
    await page.clock.setFixedTime(new Date(edited.expiresAt));
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await entries.count(), 0);
    assert.equal(await text.inputValue(), '');
    assert(!await text.isVisible());
    assert.equal((await calls()).length, started);
    await page.clock.setFixedTime(new Date(now));
  }

  // Even when the storage backend fails, clearing local data needs explicit confirmation.
  await reply({ok:false,code:'storage'});
  await op('refresh').click();
  assert((await status.innerText()).trim());
  assert(await vault.isDisabled());
  const count = (await calls()).length;
  await op('clear').click();
  await op('dismiss').click();
  await op('clear').click();
  assert.equal((await calls()).length, count);
  await reply({ok:true,entries:[]});
  await op('confirm').click();
  assert.deepEqual((await calls()).slice(count), [{generation:8,op:'clear'}]);

  // A hidden panel discards pending saves, including their private contents.
  await attach([{...user,text:'С'.repeat(2500)}]);
  await draft.click();
  assert.equal((await text.inputValue()).length, 2000);
  assert.match(await host.locator('#decisions-warning').innerText(), /2 000/);
  await text.fill('Черновик скрытого окна');
  await reply(null);
  await op('save').click();
  await page.waitForFunction(()=>typeof window.finish==='function');
  await update('ru',8,false);
  await page.evaluate(entries=>finish({ok:true,entries}), [first]);
  assert(!await host.isVisible());
  await clean();
  await update('ru',8);
  await clean();
  // A refresh in the same login does not necessarily redraw chat messages.
  assert(await draft.isVisible());
  await reply({ok:false,code:'session'});
  await menu.click();
  await host.waitFor({state:'hidden'});
  assert(!await draft.isVisible());
  await update('ru',8);
  assert(await draft.isVisible());
  await reply({ok:true,entries:[]});
  await draft.click();
  assert.equal((await text.inputValue()).length, 2000);
  await update('ru',9);
  await clean();
  assert.equal(await draft.count(), 0);

  // A failed list is not an empty journal. Expiry invalidates a prior confirmation.
  await reply({ok:false,code:'failed'});
  await menu.click();
  await status.waitFor();
  assert(await vault.isDisabled());
  await reply({ok:true,entries:[edited]});
  await op('refresh').click();
  await vault.click();
  const atConsent = (await calls()).length;
  await page.clock.setFixedTime(new Date(edited.expiresAt));
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await op('confirm').count(), 0);
  assert.equal((await calls()).length, atConsent);
  await page.clock.setFixedTime(new Date(now));
  await reply({ok:true,entries:[second]});
  await op('refresh').click();
  await reply(null);
  await vault.click();
  await op('confirm').click();
  assert.equal((await calls()).at(-1).op,'obsidian');
  assert(await vault.isDisabled());
  await update('ru',10);
  await page.evaluate(entries=>finish({ok:true,entries,opened:'requested'}), [second]);
  await clean();
  assert.equal(await host.locator('.decisions-status').textContent(), '');
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]), [0,0]);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('Audit decisions: saves, edits, filters, Obsidian consent and fallback, expiry, 4 languages, 2 themes, 4 widths and account isolation passed.');
} finally {
  await browser.close();
}
