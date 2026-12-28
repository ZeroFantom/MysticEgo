// Notes, questions and replies are plain text scoped to the current account generation.
const languages = ['ru', 'en', 'zh-CN', 'ko'];
const labels = {
  title: ['Память ассистента', 'Assistant memory', '助手记忆', '도우미 메모리'],
  intro: [
    'Выберите папку с заметками Markdown или хранилище Obsidian. Поиск работает на этом компьютере. Исходные файлы останутся без изменений.',
    'Choose a Markdown folder or an Obsidian vault. Search runs on this computer and leaves the original files unchanged.',
    '选择 Markdown 文件夹或 Obsidian 仓库。搜索在本机运行，不会修改源文件。',
    '마크다운 폴더나 Obsidian 보관함을 선택하세요. 이 컴퓨터에서 검색하며 원본 파일은 변경하지 않습니다.'
  ],
  select: ['Выбрать папку', 'Choose folder', '选择文件夹', '폴더 선택'],
  change: ['Сменить папку', 'Change folder', '更换文件夹', '폴더 변경'],
  refresh: ['Перечитать', 'Refresh notes', '刷新笔记', '노트 새로고침'],
  forget: ['Забыть папку', 'Forget folder', '忘记文件夹', '폴더 연결 해제'],
  forgetHint: [
    'Остановить запрос и очистить память, сохранив файлы',
    'Stop the request and clear memory without deleting files',
    '停止请求并清空记忆，保留文件',
    '파일은 유지하고 요청을 중지한 뒤 메모리를 비웁니다'
  ],
  notes: ['Заметок', 'Notes', '笔记', '노트'],
  skipped: ['Пропущено', 'Skipped', '已跳过', '건너뜀'],
  limited: ['Достигнут лимит. Выберите папку поменьше.', 'Limit reached. Choose a smaller folder.', '已达上限，请选择较小的文件夹。', '한도에 도달했습니다. 더 작은 폴더를 선택하세요.'],
  empty: ['Нет доступных файлов .md', 'No readable .md files', '没有可读取的 .md 文件', '읽을 수 있는 .md 파일이 없습니다'],
  question: ['Поиск по заметкам', 'Search notes', '搜索笔记', '노트 검색'],
  example: ['Что решили по проекту?', 'What did we decide about the project?', '项目做了哪些决定？', '프로젝트에 대해 무엇을 결정했나요?'],
  search: ['Найти', 'Search', '搜索', '검색'],
  none: ['Совпадений нет. Попробуйте другие слова.', 'No matches. Try different words.', '没有匹配项，请尝试其他关键词。', '검색 결과가 없습니다. 다른 단어로 검색해 보세요.'],
  sources: ['Источники', 'Sources', '来源', '출처'],
  relations: ['Связи заметки', 'Note links', '笔记链接', '노트 링크'],
  outgoing: ['Ссылки из заметки', 'Outgoing links', '出链', '나가는 링크'],
  incoming: ['Ссылки на заметку', 'Backlinks', '反向链接', '백링크'],
  brokenLink: ['Заметка не найдена', 'Note not found', '未找到笔记', '노트를 찾을 수 없음'],
  multipleLinks: ['Несколько совпадений', 'Multiple matches', '有多个匹配项', '일치하는 항목이 여러 개 있음'],
  missingAnchor: ['Заголовок или блок не найден', 'Heading or block not found', '未找到标题或块', '제목 또는 블록을 찾을 수 없음'],
  limitedLinks: ['Показаны не все связи.', 'Some links are omitted.', '仅显示部分链接。', '일부 링크만 표시됩니다.'],
  ask: ['Спросить LM Studio', 'Ask LM Studio', '询问 LM Studio', 'LM Studio에 질문'],
  disclosure: [
    'По этой кнопке локальная модель LM Studio (127.0.0.1:1234) получит вопрос и фрагменты {refs}.',
    'This button sends your question and excerpts {refs} to local LM Studio (127.0.0.1:1234).',
    '点击此按钮后，问题和片段 {refs} 将发送至本机 LM Studio（127.0.0.1:1234）。',
    '이 버튼을 누르면 질문과 발췌문 {refs}을 로컬 LM Studio(127.0.0.1:1234)로 전송합니다.'
  ],
  answer: ['Ответ LM Studio', 'LM Studio answer', 'LM Studio 的回答', 'LM Studio 답변'],
  reading: ['Читаю заметки…', 'Reading notes…', '正在读取笔记…', '노트 읽는 중…'],
  finding: ['Ищу в заметках…', 'Searching notes…', '正在搜索笔记…', '노트 검색 중…'],
  asking: ['Жду ответ LM Studio…', 'Waiting for LM Studio…', '正在等待 LM Studio 回复…', 'LM Studio 답변 대기 중…'],
  clearing: ['Очищаю память…', 'Clearing memory…', '正在清空记忆…', '메모리 비우는 중…'],
  session: ['Войдите в Audit снова.', 'Sign in to Audit again.', '请重新登录 Audit。', 'Audit에 다시 로그인하세요.'],
  folder: ['Не удалось прочитать папку. Проверьте права доступа.', 'Cannot read this folder. Check access permissions.', '无法读取此文件夹，请检查权限。', '폴더를 읽을 수 없습니다. 접근 권한을 확인하세요.'],
  query: ['Введите до 400 символов.', 'Enter up to 400 characters.', '请输入不超过 400 个字符。', '400자 이내로 입력하세요.'],
  stale: ['Заметки изменились. Перечитайте папку.', 'Notes have changed. Refresh the folder.', '笔记已更改，请刷新文件夹。', '노트가 변경되었습니다. 폴더를 새로고침하세요.'],
  ambiguous: [
    'В LM Studio несколько моделей. Задайте нужной модели идентификатор local-model и повторите запрос.',
    'LM Studio lists several models. Assign the identifier local-model to the one you want and try again.',
    'LM Studio 中有多个模型。请将所需模型的标识符设为 local-model，然后重试。',
    'LM Studio에 모델이 여러 개 있습니다. 사용할 모델의 식별자를 local-model로 설정한 다음 다시 시도하세요.'
  ],
  model: ['Ответ недоступен. Проверьте модель и сервер LM Studio.', 'No answer available. Check the LM Studio model and server.', '无法获取回答，请检查 LM Studio 模型和服务器。', '답변을 받을 수 없습니다. LM Studio 모델과 서버를 확인하세요.'],
  busy: ['Дождитесь завершения операции.', 'Wait for the current operation to finish.', '请等待当前操作完成。', '현재 작업이 끝날 때까지 기다리세요.'],
  failed: ['Не удалось выполнить запрос. Повторите попытку.', 'Request failed. Please try again.', '请求失败，请重试。', '요청에 실패했습니다. 다시 시도하세요.']
};

const progress = {select:'reading', refresh:'reading', search:'finding', ask:'asking', forget:'clearing'};

function element(tag, parent, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

export function mountKnowledge(host, api) {
  let language, generation, active = false, requestId = 0, editId = 0;
  let index = null, results = [], pending = '', message = '', searched = '';
  const t = key => labels[key][language];
  host.classList.add('desktop-card');
  host.setAttribute('aria-labelledby', 'knowledge-title');
  const title = element('h2', host);
  title.id = 'knowledge-title';
  const intro = element('p', host, 'knowledge-muted');
  const folder = element('bdi', host, 'knowledge-folder');
  const stats = element('p', host, 'knowledge-muted');
  const controls = element('div', host, 'knowledge-row');
  function button(op, parent, style = 'secondary') {
    const node = element('button', parent, style);
    node.type = op === 'search' ? 'submit' : 'button';
    node.dataset.op = op;
    if (op !== 'search') node.onclick = () => run(op);
    return node;
  }
  const select = button('select', controls);
  const refresh = button('refresh', controls);
  const forget = button('forget', controls, 'plain');
  const form = element('form', host);
  form.autocomplete = 'off';
  const label = element('label', form);
  label.htmlFor = 'knowledge-query';
  const row = element('div', form, 'knowledge-row');
  const input = element('input', row);
  input.id = label.htmlFor;
  input.maxLength = 400;
  input.required = true;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.autocapitalize = 'off';
  input.setAttribute('autocorrect', 'off');
  const search = button('search', row, '');
  const feedback = element('p', host, 'knowledge-status');
  feedback.setAttribute('role', 'status');
  const evidence = element('div', host, 'knowledge-evidence');
  const sources = element('h3', evidence);
  sources.id = 'knowledge-sources';
  const list = element('ol', evidence);
  list.tabIndex = 0;
  list.setAttribute('aria-labelledby', sources.id);
  const send = element('div', evidence, 'knowledge-row');
  const disclosure = element('p', send, 'knowledge-muted');
  disclosure.id = 'knowledge-disclosure';
  const ask = button('ask', send);
  ask.setAttribute('aria-describedby', disclosure.id);
  const reply = element('div', evidence, 'knowledge-reply');
  reply.setAttribute('aria-live', 'polite');
  const replyTitle = element('h3', reply);
  const answer = element('p', reply);

  function render() {
    host.lang = languages[language];
    title.textContent = t('title');
    intro.textContent = t('intro');
    intro.hidden = !!index;
    folder.textContent = index?.folder || '';
    stats.textContent = index ? [
      index.count ? t('notes') + ' ' + index.count : t('empty'),
      index.skipped && t('skipped') + ' ' + index.skipped,
      index.truncated && t('limited')
    ].filter(Boolean).join(' · ') : '';
    select.textContent = t(index ? 'change' : 'select');
    refresh.textContent = t('refresh');
    forget.textContent = t('forget');
    forget.title = t('forgetHint');
    select.disabled = refresh.disabled = !!pending;
    refresh.hidden = !index;
    forget.hidden = !index && !pending;
    forget.disabled = pending === 'forget';
    form.hidden = !index?.count;
    input.disabled = ['select','refresh','forget'].includes(pending);
    label.textContent = t('question');
    input.placeholder = t('example');
    search.textContent = t('search');
    search.disabled = !!pending || !input.value.trim();
    feedback.textContent = pending ? t(progress[pending]) : message ? t(message) : '';
    evidence.hidden = !results.length;
    sources.textContent = t('sources');
    for (const node of list.querySelectorAll('[data-relation-label]')) {
      const label = t(node.dataset.relationLabel);
      if (node.textContent !== label) node.textContent = label;
    }
    ask.textContent = t('ask');
    ask.disabled = !!pending;
    const refs = results.slice(0, 3).map((_, i) => '[' + (i + 1) + ']').join(', ');
    disclosure.textContent = t('disclosure').replace('{refs}', refs);
    replyTitle.textContent = t('answer');
    reply.hidden = !answer.textContent;
  }

  // Keep the surrounding result, focus and disclosure state intact on locale changes.
  function showRelations(item, name, {outgoing = [], incoming = [], truncated} = {}) {
    const count = outgoing.length + incoming.length;
    if (!count && !truncated) return;
    const details = element('details', item, 'knowledge-links');
    const summary = element('summary', details);
    const caption = element('span', summary);
    caption.dataset.relationLabel = 'relations';
    caption.id = name.id + '-links';
    summary.setAttribute('aria-labelledby', caption.id + ' ' + name.id);
    if (count) summary.append(' · ' + count);
    summary.onkeydown = event => {
      if (event.key === 'Escape' && details.open) {
        event.preventDefault();
        event.stopPropagation();
        details.open = false;
      }
    };
    const statusLabels = {missing:'brokenLink', ambiguous:'multipleLinks', anchor:'missingAnchor'};
    if (count) {
      const groups = element('dl', details);
      for (const [direction, rows] of [['outgoing', outgoing], ['incoming', incoming]]) {
        if (!rows.length) continue;
        element('dt', groups).dataset.relationLabel = direction;
        for (const {target, path, line, status} of rows) {
          const entry = element('dd', groups);
          if (target && target !== path) {
            element('bdi', entry).textContent = target;
            if (path) entry.append(' → ');
          }
          if (path) element('bdi', entry).textContent = path + (line ? ':' + line : '');
          if (Object.hasOwn(statusLabels, status)) {
            element('span', entry, 'knowledge-issue').dataset.relationLabel = statusLabels[status];
          }
        }
      }
    }
    if (truncated) element('p', details, 'knowledge-muted').dataset.relationLabel = 'limitedLinks';
  }

  function showResults(items, query = '') {
    searched = query;
    results = items;
    list.replaceChildren();
    list.scrollTop = 0;
    answer.textContent = '';
    items.forEach(({title, path, excerpt, line, relations}, i) => {
      const item = element('li', list);
      element('span', item, 'knowledge-ref').textContent = '[' + (i + 1) + ']';
      const name = element('bdi', item, 'knowledge-name');
      name.id = 'knowledge-source-' + i;
      name.textContent = title;
      element('bdi', item, 'knowledge-path').textContent = path + ':' + line;
      element('p', item).textContent = excerpt;
      if (relations) showRelations(item, name, relations);
    });
  }

  function reset() {
    requestId++;
    editId++;
    index = null;
    input.value = '';
    pending = message = '';
    showResults([]);
  }

  async function run(op) {
    if (!active || host.hidden || (pending && op !== 'forget')) return;
    if (op === 'ask' && (!results.length || searched !== input.value.trim())) return;
    const payload = {op, generation};
    if (op === 'search' || op === 'ask') {
      payload.query = input.value.trim();
      if (!payload.query || !index?.count) return;
    }
    if (op === 'forget') reset();
    const edit = editId;
    const current = ++requestId;
    pending = op;
    message = '';
    if (op === 'search') showResults([]);
    if (op === 'ask') answer.textContent = '';
    render();
    let result;
    try { result = await api.knowledge(payload); }
    catch { result = {ok:false, code:'failed'}; }
    if (current !== requestId) return;
    pending = '';
    if (edit !== editId && payload.query && result?.code !== 'session') return render();
    if (!result?.ok) {
      const code = result?.code;
      if (code === 'session') reset();
      if (code === 'stale' || op === 'refresh') showResults([]);
      if (code !== 'cancelled') message = Object.hasOwn(labels, code) ? code : 'failed';
    } else if (op === 'select' || op === 'refresh') {
      if (op === 'select') reset();
      else showResults([]);
      index = result;
    } else if (op === 'search') {
      showResults(result.results, payload.query);
      if (!results.length) message = 'none';
    } else if (op === 'ask') {
      answer.textContent = result.answer;
    }
    render();
    if (result?.ok && op === 'select' && index?.count) input.focus();
    if (result?.ok && op === 'forget') select.focus();
  }

  form.onsubmit = event => {
    event.preventDefault();
    void run('search');
  };
  input.oninput = () => {
    editId++;
    showResults([]);
    message = '';
    render();
  };
  host.hidden = true;
  return {
    update({visible, generation:next, language:locale}) {
      const show = visible === true && Number.isSafeInteger(next);
      const lang = languages.indexOf(languages.includes(locale) ? locale : 'en');
      if (generation === next && active === show && language === lang) return;
      if (!show || generation !== next) reset();
      active = show;
      host.hidden = !show;
      language = lang;
      generation = next;
      render();
    }
  };
}
