// Isolated AuditDesktop panel. No real vault, account, model or external requests.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const resources = new Map();
for (const path of ['station/knowledge/view.js', 'station/knowledge/view.css', 'control/style.css', 'station/station.css']) {
  resources.set('/' + path, await readFile(new URL('../../desktop/' + path, import.meta.url), 'utf8'));
}
resources.set('/fixture.js', `
  import {mountKnowledge} from './station/knowledge/view.js';
  window.calls = [];
  window.paused = '';
  window.problem = '';
  window.fallback = '';
  const folder = {ok:true, folder:'Obsidian <script>vault</script>', count:4, skipped:2, truncated:true};
  const source = {path:'Каталог/' + 'W'.repeat(140) + '.md', line:12, title:'Моя заметка',
    excerpt:'<img src=x onerror=alert(1)> [link](https://external.invalid) ' + 'Q'.repeat(145)};
  const relations = {
    outgoing:[
      {target:'Маршрут#Путь',status:'resolved',path:'Архив/' + 'W'.repeat(200) + '.md',line:9},
      {target:'<a href="https://external.invalid">План</a>',status:'missing'},
      {target:'Атлас',status:'ambiguous'},
      {target:'Лето#Закат',status:'anchor',path:'Лето.md'}
    ],
    incoming:[{path:'Дневник/' + 'R'.repeat(200) + '.md',line:24}], truncated:true
  };
  const results = [{...source,relations}, source, {...source,relations:{outgoing:[], incoming:[], truncated:false}},
    {...source,relations:{outgoing:[], incoming:[], truncated:true}}];
  const api = {async knowledge(payload) {
    if (payload.op === 'setToken') {
      const {token,...safe} = payload;
      calls.push({...safe, exact:token === 'synthetic-only'});
    } else calls.push(payload);
    if (payload.op === paused) return new Promise(resolve=>{window.finish = resolve});
    if (problem) return {ok:false, code:problem};
    if (payload.op === 'openVault') return {ok:true,opened:'choose'};
    if (payload.op === 'openNote') return {ok:true,opened:'requested'};
    if (payload.op === 'prepareSemantic') return {ok:true, truncated:true,
      passages:Array.from({length:payload.query==='limit'?33:32},(_,i)=>({
        ...source,line:i+1,duplicates:i===0?2:0,excerpt:i===0?'  <img src=x>   ':source.excerpt
      }))};
    if (payload.op === 'semantic') return {ok:true, fallback,
      results:payload.query==='empty'?[]:fallback?results:[{...source,duplicates:2,review:true},source]};
    if (payload.op === 'search') return {ok:true, results:payload.query==='missing' ? [] : results};
    if (payload.op === 'ask') return {ok:true, answer:payload.positions?.includes(3)
      ? 'Две версии [4] [2]. Повтор [4].' : '<button>Do not run</button> [1]'};
    if (['forget','setToken','removeToken'].includes(payload.op)) return {ok:true};
    return folder;
  }};
  window.panel = mountKnowledge(document.getElementById('knowledge'),api);
`);

const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin === 'https://knowledge.invalid') {
      if (pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',body:`
        <!doctype html><html data-theme="dark" data-interface="simplified">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'">
        <link rel="stylesheet" href="/control/style.css">
        <link rel="stylesheet" href="/station/station.css">
        <link rel="stylesheet" href="/station/knowledge/view.css">
        <main><section id="knowledge" hidden></section></main>
        <script type="module" src="/fixture.js"></script></html>`});
      if (resources.has(pathname)) return route.fulfill({
        contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
        body:resources.get(pathname)
      });
    }
    external.push(pathname);
    return route.abort();
  });
  await page.goto('https://knowledge.invalid/');
  const host = page.locator('#knowledge'), input = host.locator('#knowledge-query');
  const token = host.locator('#knowledge-token'), persist = host.locator('#knowledge-persist');
  const settings = host.locator('.knowledge-credentials'), menu = settings.locator('summary');
  const op = key => host.locator('[data-op="' + key + '"]');
  const update = (language='ru', generation=7, visible=true) =>
    page.evaluate(state=>panel.update(state), {language,generation,visible});
  const search = async text => { await input.fill(text); await input.press('Enter'); };
  const clean = async () => {
    assert.equal(await host.locator('li, .knowledge-links, img, a, script').count(), 0);
    assert.equal(await settings.evaluate(el=>el.open), false);
    assert.equal(await token.inputValue(), '');
    assert.equal(await persist.isChecked(), false);
    assert.equal(await input.inputValue(), '');
    assert.equal(await host.locator('.knowledge-folder').textContent(), '');
    assert.equal(await host.locator('.knowledge-question').textContent(), '');
    assert.equal(await host.locator('.knowledge-citations button').count(),0);
    assert.equal(await host.locator('.knowledge-reply p').textContent(), '');
  };
  assert.equal(await host.isVisible(), false);
  await update();
  assert(await op('openVault').isHidden());
  const starMotion = () => host.locator('.knowledge-star').evaluate(el=>getComputedStyle(el).animationName);
  assert.equal(await starMotion(),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await starMotion(),'knowledge-float');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await starMotion(),'none');
  await op('select').focus();
  await page.keyboard.press('Enter');
  assert.equal(await input.evaluate(el=>el === document.activeElement), true);
  // Pointer placement depends on fonts and browser scroll anchoring. Check
  // both buttons deliberately, including reduced motion with active hover.
  for (const key of ['select','openVault']) {
    await op(key).hover();
    assert.equal(await op(key).evaluate(el=>getComputedStyle(el).translate),'none');
  }
  await search('  план  ');
  assert.equal(await host.locator('li').count(), 4);
  assert.match(await host.locator('li').first().textContent(), /\.md:12/);
  assert.match(await host.locator('#knowledge-disclosure').innerText(), /127\.0\.0\.1:1234/);
  assert.match(await host.locator('#knowledge-disclosure').innerText(), /\[1\], \[2\], \[3\]/);
  assert.deepEqual(await page.evaluate(()=>calls), [
    {op:'select',generation:7}, {op:'search',generation:7,query:'план'}
  ]);
  // Links are inert local metadata. Inspecting them must not ask the model or navigate.
  const details = host.locator('.knowledge-links');
  const links = details.first(), toggle = links.locator('summary');
  assert.equal(await details.count(), 2);
  assert.equal(await links.evaluate(el=>el.open), false);
  await host.locator('ol').focus();
  await page.keyboard.press('Tab');
  const choices = host.locator('[data-source]');
  assert.equal(await choices.count(),4);
  assert(await choices.first().evaluate(box=>box===document.activeElement && box.matches(':focus-visible')));
  assert(await choices.last().isDisabled());
  await page.keyboard.press('Tab');
  assert(await toggle.evaluate(el=>el.matches(':focus-visible') && getComputedStyle(el).outlineStyle==='solid'));
  await toggle.hover();
  await page.keyboard.press('Enter');
  assert.equal(await links.evaluate(el=>el.open), true);
  assert.equal(await links.locator('dd').count(), 5);
  assert.match(await links.innerText(), /Маршрут#Путь.*[\s\S]*\.md:9/);
  assert.match(await links.innerText(), /Дневник\/R+\.md:24/);
  assert.match(await links.innerText(), /<a href=/);
  assert.equal(await links.locator('a, img, button, script').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await links.evaluate(el=>el.open), false);
  assert(await toggle.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Space');
  await details.last().locator('summary').click();
  assert.equal(await page.evaluate(()=>calls.length), 2);
  await op('ask').focus();
  await page.keyboard.press('Space');
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)), {op:'ask', generation:7, query:'план', positions:[0,1,2]});
  assert.equal(await host.locator('.knowledge-reply p').textContent(), '<button>Do not run</button> [1]');
  assert.equal(await host.locator('li img, li a, .knowledge-reply button, script').count(), 0);

  const cited=host.locator('.knowledge-citations button');
  const focusCitation=async (button,position)=>{
    const count=await page.evaluate(()=>calls.length);
    await button.focus();
    await page.keyboard.press('Enter');
    assert(await host.locator('ol > li').nth(position).evaluate(row=>{
      const list=row.parentElement.getBoundingClientRect(),box=row.getBoundingClientRect();
      return document.activeElement===row && box.top<list.bottom && box.bottom>list.top;
    }));
    await page.keyboard.press('Escape');
    assert(await button.evaluate(el=>document.activeElement===el));
    assert.equal(await page.evaluate(()=>calls.length),count);
  };
  assert.equal(await cited.count(),1);
  await focusCitation(cited.first(),0);
  const headings = {ru:'Память ассистента', en:'Assistant memory', 'zh-CN':'助手记忆', ko:'도우미 메모리'};
  const relationTitles = {ru:'Связи заметки', en:'Note links', 'zh-CN':'笔记链接', ko:'노트 링크'};
  const translations = new Set();
  await menu.click();
  assert.equal(await token.getAttribute('type'), 'password');
  assert.equal(await token.getAttribute('autocomplete'), 'off');
  assert(await op('setToken').isDisabled());
  assert(!await persist.isChecked());
  for (const [language, heading] of Object.entries(headings)) {
    await update(language);
    await update(language);
    assert.equal(await host.locator('h2').innerText(), heading);
    for(const text of [await cited.first().getAttribute('aria-label'), await choices.first().getAttribute('aria-label'), await host.locator('#knowledge-selection').innerText()]){
      assert(text && !translations.has(text));
      translations.add(text);
    }
    assert.equal(await links.evaluate(el=>el.open), true);
    assert((await toggle.innerText()).includes(relationTitles[language]));
    const captions = await links.locator('[data-relation-label]').allTextContents();
    assert.equal(captions.length, 7);
    assert(captions.every(value=>value && !translations.has(value)));
    captions.forEach(value=>translations.add(value));
    for (const loc of [menu, op('setToken'), op('removeToken'), op('openVault'), op('openNote').first(), settings.locator('.knowledge-persist')]) {
      const text = await loc.innerText();
      assert(text && !translations.has(text));
      translations.add(text);
    }
    assert((await details.last().innerText()).includes(captions.at(-1)));
    assert.equal(await host.locator('.knowledge-reply p').textContent(), '<button>Do not run</button> [1]');
    assert.equal(await input.inputValue(), '  план  ');
    assert.equal(await host.locator('li').count(), 4);
    for (const theme of ['light','dark']) {
      await page.evaluate(value=>document.documentElement.dataset.theme = value, theme);
      for (const width of [320,390,768,1440]) {
        await page.setViewportSize({width,height:800});
        const overflow = await host.evaluate(root => {
          const elements = [document.documentElement, root, ...root.querySelectorAll('p,ol,li,button,bdi,details,summary,dl,dd,label,input')];
          return elements.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.tagName);
        });
        assert.deepEqual(overflow, [], language + ' ' + theme + ' ' + width);
        if (width <= 390) {
          const [left,right]=await host.locator('[data-op=select],[data-op=openVault]').evaluateAll(
            buttons=>buttons.map(button=>button.getBoundingClientRect().toJSON()));
          assert.equal(left.y, right.y);
          assert.equal(left.height, right.height);
          assert(left.height>=44);
        }
      }
    }
  }
  assert.equal(await page.evaluate(()=>calls.length), 3);
  await update('ru');
  await op('openVault').click();
  assert.match(await host.getByRole('status').innerText(),/Открыть папку как хранилище/);
  await op('openNote').nth(1).focus();
  await page.keyboard.press('Enter');
  assert.match(await host.getByRole('status').innerText(),/Запрос передан/);
  assert.deepEqual(await page.evaluate(()=>calls.slice(-2)), [
    {op:'openVault',generation:7,language:'ru'},
    {op:'openNote',generation:7,language:'ru',position:1}
  ]);
  assert.equal(await host.locator('.knowledge-reply p').textContent(), '<button>Do not run</button> [1]');
  // Only the chosen rows may be sent. Changing the selection invalidates the displayed answer.
  const callsBefore = await page.evaluate(()=>calls.length);
  await choices.first().focus();
  await page.keyboard.press('Space');
  assert(await host.locator('.knowledge-reply').isHidden());
  assert(await choices.last().isEnabled());
  await choices.nth(2).uncheck();
  await choices.last().check();
  assert.match(await host.locator('#knowledge-disclosure').innerText(),/\[2\], \[4\]/);
  assert.equal(await page.evaluate(()=>calls.length),callsBefore);
  await op('ask').click();
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{op:'ask', generation:7, query:'план', positions:[1,3]});
  assert.deepEqual(await cited.evaluateAll(nodes=>nodes.map(el=>el.dataset.citation)),['4','2']);
  await focusCitation(cited.first(),3);
  await focusCitation(cited.last(),1);
  for(const problem of ['insufficient','unverifiedNumber','disagreement','invalidAnswer']){
    await page.evaluate(value=>window.problem=value,problem);
    await op('ask').click();
    assert.equal(await cited.count(),0);
    assert(await host.locator('.knowledge-reply').isHidden());
    assert.equal(await host.locator('[data-source]:checked').count(),2);
    const messages=new Set();
    for(const lang of Object.keys(headings)){
      await update(lang);
      const message=await host.getByRole('status').innerText();
      assert(message && !messages.has(message));
      messages.add(message);
    }
    await update();
    assert.match(await host.getByRole('status').innerText(),({insufficient:/не нашла ответа/,disagreement:/расходятся/,invalidAnswer:/проверить ответ/,unverifiedNumber:/числ/})[problem]);
  }
  await page.evaluate(()=>window.problem='');
  await choices.nth(1).uncheck();
  await choices.last().uncheck();
  assert(await op('ask').isDisabled());
  assert.equal(await host.locator('#knowledge-disclosure').textContent(),'');
  for (const i of [0,1,2]) await choices.nth(i).check();
  assert(await choices.last().isDisabled());
  const draft = async () => {
    await token.fill('synthetic-only');
    await persist.check();
  };
  await draft();
  await menu.click();
  assert.equal(await token.inputValue(), '');
  assert(!await persist.isChecked());
  await menu.click();
  await draft();
  await token.press('Escape');
  assert.equal(await token.inputValue(), '');
  assert(await menu.evaluate(el=>el===document.activeElement));
  const feedback = host.getByRole('status');
  for (const language of Object.keys(headings)) {
    await update(language);
    const expectMessage = async () => {
      const text = await feedback.innerText();
      assert(text && !translations.has(text));
      translations.add(text);
      assert.equal(await token.inputValue(), '');
      assert(!await persist.isChecked());
      assert(!await host.evaluate(el=>el.innerHTML.includes('synthetic-only')));
    };
    const before = await page.evaluate(()=>calls.length);
    await page.evaluate(()=>window.problem='auth');
    await op('ask').click();
    assert(await settings.evaluate(el=>el.open));
    assert(await token.evaluate(el=>el===document.activeElement));
    await expectMessage();
    await token.fill('X'.repeat(2049));
    await op('setToken').click();
    await expectMessage();
    await page.evaluate(()=>window.problem='storage');
    await draft();
    await op('setToken').click();
    await expectMessage();
    assert(await token.isVisible());
    await page.evaluate(()=>{window.problem='';window.paused='setToken'});
    await token.fill('synthetic-only');
    await op('setToken').click();
    assert.equal(await token.inputValue(), '');
    await page.evaluate(()=>{window.paused='';finish({ok:true})});
    await expectMessage();
    await menu.click();
    await draft();
    await op('setToken').click();
    await expectMessage();
    await menu.click();
    await draft();
    await op('removeToken').click();
    await expectMessage();
    assert.deepEqual(await page.evaluate(n=>calls.slice(n),before), [
      {op:'ask', generation:7, query:'план', positions:[0,1,2]},
      {op:'setToken', generation:7, exact:true, persist:true},
      {op:'setToken', generation:7, exact:true, persist:false},
      {op:'setToken', generation:7, exact:true, persist:true},
      {op:'removeToken', generation:7}
    ]);
  }
  await menu.click();
  await draft();
  await page.evaluate(()=>window.problem='token');
  await op('setToken').click();
  assert.equal(await token.inputValue(), '');
  assert(!await persist.isChecked());
  await draft();
  await host.evaluate(el=>el.parentElement.hidden=true);
  assert.equal(await token.inputValue(), '');
  await host.evaluate(el=>el.parentElement.hidden=false);
  assert(!await settings.evaluate(el=>el.open));
  await update();
  await page.evaluate(()=>window.problem='cancelled');
  await op('select').click();
  assert.equal(await host.locator('li').count(), 4);
  await page.evaluate(()=>window.problem='stale');
  await op('ask').click();
  assert.equal(await host.locator('li').count(), 0);
  assert.match(await host.getByRole('status').innerText(), /Перечитайте/);
  await page.evaluate(()=>window.problem='');
  await op('refresh').click();
  assert.equal(await input.inputValue(), '  план  ');
  await search('план');
  await toggle.click();
  await page.evaluate(()=>window.problem='folder');
  await op('refresh').click();
  assert.equal(await details.count(), 0);
  await page.evaluate(()=>window.problem='');
  await op('refresh').click();
  await search('missing');
  assert.equal(await op('ask').isVisible(), false);

  // Edits, disconnects, changes of account and forgetting a folder invalidate pending results.
  await page.evaluate(()=>window.paused='search');
  await search('первый запрос');
  await input.fill('второй запрос');
  await page.evaluate(()=>finish({ok:true, results:[{title:'late', path:'note.md', line:1, excerpt:'secret'}]}));
  assert.equal(await host.locator('li').count(), 0);
  await page.evaluate(()=>window.paused='');
  await search('снова');
  await page.evaluate(()=>window.problem='ambiguous');
  await op('ask').click();
  assert.match(await host.getByRole('status').innerText(), /local-model/);
  await page.evaluate(()=>window.problem='model');
  await op('ask').click();
  assert.match(await host.getByRole('status').innerText(), /LM Studio/);
  assert.equal(await host.locator('li').count(), 4);
  await page.evaluate(()=>window.problem='');
  await page.evaluate(()=>window.paused='ask');
  await op('ask').click();
  await input.fill('другой вопрос');
  await page.evaluate(()=>finish({ok:true,answer:'stale answer'}));
  assert.equal(await host.locator('.knowledge-reply p').textContent(), '');
  assert.equal(await op('ask').isVisible(), false);
  const interrupted = async () => {
    await search('новый запрос');
    await op('ask').click();
    assert.equal(await op('forget').isEnabled(), true);
  };
  await interrupted();
  await update('ru',8);
  await page.evaluate(()=>finish({ok:true,answer:'other account'}));
  await clean();
  await op('select').click();
  await interrupted();
  await op('forget').click();
  await page.evaluate(()=>finish({ok:true,answer:'forgotten folder'}));
  await clean();
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)), {op:'forget',generation:8});
  await op('select').click();
  await interrupted();
  await host.evaluate(el=>el.hidden=true);
  await update('ru',8,false);
  await page.evaluate(()=>finish({ok:true,answer:'hidden panel'}));
  assert.equal(await host.isVisible(), false);
  await clean();
  await update('ru',8);
  await clean();
  await page.evaluate(()=>window.paused='');
  await op('select').click();
  await search('остановка');
  await page.evaluate(()=>window.problem='session');
  await op('ask').click();
  await clean();
  assert.match(await host.getByRole('status').innerText(), /Audit/);
  await menu.click();
  await draft();
  await update('ru',9);
  await clean();
  await menu.click();
  await draft();
  await update('ru',9,false);
  await clean();

  // Semantic search is a separate, two-step action. Cancel does not invoke the model.
  await update('ru',10);
  await page.evaluate(()=>window.problem='');
  await op('select').click();
  const prepare = op('prepareSemantic'), confirmSearch = op('semantic'), cancel = op('cancelSemantic');
  const list = host.locator('ol'), consent = host.locator('#knowledge-consent');
  const query = 'встреча <img src=x>', request = {generation:10,query};
  await search('  ' + query + '  ');
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)), {op:'search',...request});
  await op('ask').click();
  const start = await page.evaluate(()=>calls.length);
  await prepare.focus();
  await page.keyboard.press('Space');
  assert.equal(await host.locator('.knowledge-reply p').textContent(), '');
  assert(!(await op('ask').isVisible()));
  assert(await list.evaluate(el=>el===document.activeElement && el.scrollHeight>el.clientHeight));
  assert.equal(await host.locator('li').count(), 32);
  assert.equal(await host.locator('.knowledge-question').textContent(), query);
  assert.equal(await host.locator('li p').first().textContent(), '  <img src=x>   ');
  assert.equal(await host.locator('img, a, script').count(), 0);
  assert.match(await host.locator('#knowledge-scope').innerText(), /часть заметок/);
  for (const language of Object.keys(headings)) {
    await update(language,10);
    for (const loc of [prepare, confirmSearch, cancel, consent, host.locator('.knowledge-copies')]) {
      const text = await loc.innerText();
      assert(text && !translations.has(text));
      translations.add(text);
    }
    assert.match(await consent.innerText(), /LM Studio.*127\.0\.0\.1:1234/);
    for (const theme of ['light','dark']) {
      await page.evaluate(value=>document.documentElement.dataset.theme = value, theme);
      for (const width of [320,390,768,1440]) {
        await page.setViewportSize({width,height:800});
        assert(await host.evaluate(root=>[document.documentElement, root, ...root.querySelectorAll('p,ol,li,button,bdi')]
          .every(e=>e.scrollWidth<=e.clientWidth+1)), language + ' ' + theme + ' ' + width);
      }
    }
  }
  await update('ru',10);
  await page.keyboard.press('Escape');
  assert(await input.evaluate(el=>el===document.activeElement));
  await prepare.click();
  await cancel.click();
  assert.equal(await host.locator('li').count(), 0);
  await prepare.click();
  await input.fill('limit');
  assert(!(await confirmSearch.isVisible()));
  assert.deepEqual(await page.evaluate(n=>calls.slice(n),start),
    Array.from({length:3},()=>({op:'prepareSemantic',...request})));
  await prepare.click();
  assert(!(await confirmSearch.isVisible())); // Reject oversized previews.
  await page.evaluate(()=>window.paused='prepareSemantic');
  await prepare.click();
  await input.fill(query);
  await page.evaluate(()=>{window.paused='';finish({ok:true, passages:[{excerpt:'late'}]})});
  assert.equal(await host.locator('li').count(), 0);
  await prepare.click();
  await page.keyboard.press('Tab');
  assert(await cancel.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(()=>calls.slice(-2)), [
    {op:'prepareSemantic',...request}, {op:'semantic',...request}
  ]);
  assert.equal(await host.locator('li').count(), 2);
  assert(await list.evaluate(el=>el===document.activeElement));
  assert.match(await host.locator('.knowledge-review').innerText(), /Сверьте источники/);
  assert.match(await host.locator('.knowledge-copies').innerText(), /Копий · 2/);
  assert.match(await host.locator('#knowledge-scope').innerText(), /сверены с файлами.*\d/);
  for (const language of Object.keys(headings)) {
    await update(language,10);
    const text = await host.locator('.knowledge-review').innerText();
    assert(text && !translations.has(text));
    translations.add(text);
  }
  await update('ru',10);
  assert(await op('ask').isVisible());
  assert(await op('ask').isDisabled());
  assert.equal(await host.locator('[data-source]:checked').count(),0);
  await choices.first().check();
  assert(await op('ask').isEnabled());
  assert.match(await host.locator('#knowledge-disclosure').innerText(),/\[1\]/);
  assert(!(await confirmSearch.isVisible()));
  await input.fill('empty');
  await prepare.click();
  await confirmSearch.click();
  assert.match(await feedback.innerText(), /Попробуйте поиск по тексту/);
  assert(await input.evaluate(el=>el===document.activeElement));
  assert(!(await op('ask').isVisible()));
  await input.fill(query);
  for (const reason of ['embedding','auth','storage']) {
    await page.evaluate(value=>window.fallback=value, reason);
    await prepare.click();
    await confirmSearch.click();
    assert.equal(await host.locator('li').count(), 4);
    assert.match(await feedback.innerText(), /Выполнен поиск по тексту/);
    assert.equal(await host.locator('#knowledge-sources').innerText(), 'Совпадения по тексту');
    assert(await op('ask').isDisabled());
    assert.equal(await host.locator('[data-source]:checked').count(),0);
    assert.equal(await settings.evaluate(el=>el.open), reason!=='embedding');
    if (reason!=='embedding') await menu.click();
  }
  await prepare.click();
  await page.evaluate(()=>window.problem='stale');
  await confirmSearch.click();
  assert.match(await feedback.innerText(), /Перечитайте/);
  assert.equal(await host.locator('li').count(), 0);
  await page.evaluate(()=>{window.problem='';window.paused='semantic'});
  await prepare.click();
  await confirmSearch.click();
  await op('forget').click();
  await page.evaluate(()=>finish({ok:true, results:[{excerpt:'late'}]}));
  await clean();
  await op('select').click();
  await input.fill(query);
  await prepare.click();
  await update('ru',11);
  await clean();
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]), [0,0]);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Audit memory: key handling, keyboard, note links, 4 languages, 2 themes, 4 widths, semantic preview, fallback, explicit local prompt, stale results and account isolation passed.');
} finally {
  await browser.close();
}
