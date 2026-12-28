// Local decision journal. Chat messages are only copied into a draft on request.
const languages = ['ru', 'en', 'zh-CN', 'ko'];
const days = [1, 7, 30, 90];
const maxLength = 2000;
const labels = {
  title: ['Журнал решений', 'Decision journal', '决策日志', '결정 기록'],
  intro: [
    'Записи видны только на этом ПК. Audit не отправляет их модели автоматически. При первом сохранении Audit проверяет наличие исходного сообщения в Orchestra.',
    'Entries are visible only on this PC. Audit does not send them to the model automatically. On first save, Audit checks that the original message exists in Orchestra.',
    '记录仅在此电脑上可见。Audit 不会自动将其发送给模型。首次保存时，Audit 会检查 Orchestra 中是否存在原始消息。',
    '기록은 이 PC에서만 볼 수 있습니다. Audit은 기록을 모델에 자동으로 보내지 않습니다. 처음 저장할 때 Orchestra에 원본 메시지가 있는지 확인합니다.'
  ],
  obsidian: ['Открыть в Obsidian', 'Open in Obsidian', '在 Obsidian 中打开', 'Obsidian에서 열기'],
  startVault: ['Создать хранилище Obsidian', 'Create an Obsidian vault', '创建 Obsidian 仓库', 'Obsidian 보관함 만들기'],
  chooseFolder: ['Выбрать папку…', 'Choose folder…', '选择文件夹…', '폴더 선택…'],
  emptyVault: [
    'Решений в журнале — 0. Выберите, где создать папку со стартовой заметкой Markdown для Obsidian.',
    'Your journal has 0 decisions. Choose where to create a folder with a starter Markdown note for Obsidian.',
    '日志中有 0 条决策。请选择新建文件夹的位置，其中将包含一篇 Obsidian 入门 Markdown 笔记。',
    '저장된 결정이 0개입니다. Obsidian용 첫 Markdown 노트가 담긴 새 폴더의 위치를 선택하세요.'
  ],
  obsidianWarning: [
    'Решений в копии — {count}. В неё войдут все записи, включая скрытые фильтром. Выберите, где создать новую папку со связанными заметками Markdown.',
    'The copy will include all {count} decisions, even those hidden by filters. Choose where to create a new folder of linked Markdown notes.',
    '副本将包含全部 {count} 条决策，包括被筛选条件隐藏的记录。请选择新建文件夹的位置，用于保存相互链接的 Markdown 笔记。',
    '필터로 숨긴 기록까지 총 {count}개의 결정을 복사합니다. 서로 연결된 Markdown 노트를 저장할 새 폴더의 위치를 선택하세요.'
  ],
  vaultPrivacy: [
    'Файлы сохранятся без шифрования и останутся после удаления или истечения срока записей в Audit. Сторонние сервисы могут синхронизировать выбранную папку.',
    'Files are unencrypted and remain after entries expire or are deleted in Audit. Other services may sync the chosen folder.',
    '文件未经加密，即使记录在 Audit 中过期或被删除，文件仍会保留。其他服务可能会同步所选文件夹。',
    '파일은 암호화되지 않으며 Audit에서 기록이 만료되거나 삭제되어도 남습니다. 다른 서비스가 선택한 폴더를 동기화할 수 있습니다.'
  ],
  vaultRequested: [
    'Копия сохранена. Запрос на открытие отправлен в Obsidian.',
    'Copy saved. An open request was sent to Obsidian.',
    '已保存副本并向 Obsidian 发送打开请求。',
    '사본을 저장하고 Obsidian에 열기 요청을 보냈습니다.'
  ],
  vaultChoose: [
    'Копия сохранена. В Obsidian запрошен выбор хранилища.',
    'Copy saved. Opening the Obsidian vault switcher.',
    '副本已保存。正在打开 Obsidian 仓库选择窗口。',
    '사본을 저장했습니다. Obsidian 보관함 선택 창을 여는 중입니다.'
  ],
  vaultFolder: ['Папка с копией открыта.', 'The folder containing the copy is open.', '已打开副本所在的文件夹。', '사본이 있는 폴더를 열었습니다.'],
  vaultSaved: ['Копия сохранена в новой папке.', 'Copy saved in a new folder.', '副本已保存到新文件夹。', '새 폴더에 사본을 저장했습니다.'],
  vaultHelp: [
    'При первом запуске Obsidian выберите «Открыть папку как хранилище» и укажите новую папку. Для поиска в Audit выберите её в разделе «Память ассистента».',
    'For first use, choose “Open folder as vault” in Obsidian and select the new folder. To search in Audit, select it under Assistant memory.',
    '首次使用时，请在 Obsidian 中选择“打开文件夹作为仓库”，然后选择新建的文件夹。要在 Audit 中搜索，请在“助手记忆”中选择该文件夹。',
    '처음 사용할 때는 Obsidian에서 “폴더를 보관함으로 열기”를 선택하고 새 폴더를 지정하세요. Audit에서는 도우미 메모리에서 해당 폴더를 선택해 검색하세요.'
  ],
  draft: ['В черновик', 'Create draft', '创建草稿', '초안 만들기'],
  user: ['Ваше сообщение', 'Your message', '你的消息', '내 메시지'],
  assistant: ['Предположение ассистента', 'Assistant assumption', '助手的推测', '도우미의 추정'],
  text: ['Черновик решения', 'Decision draft', '决策草稿', '결정 초안'],
  editing: ['Изменить решение', 'Edit decision', '编辑决策', '결정 수정'],
  shortened: [
    'Сообщение длиннее 2 000 символов. В черновик попало только начало. Проверьте текст перед сохранением.',
    'The message exceeds 2,000 characters. Only the beginning was copied. Review the draft before saving.',
    '消息超过 2,000 个字符，仅复制了开头部分。保存前请核对草稿。',
    '메시지가 2,000자를 초과해 앞부분만 복사했습니다. 저장하기 전에 초안을 검토하세요.'
  ],
  retention: ['Срок после сохранения', 'Keep after saving', '保存后保留时间', '저장 후 보관 기간'],
  day: ['1 день', '1 day', '1 天', '1일'],
  days: ['дней', 'days', '天', '일'],
  save: ['Сохранить', 'Save', '保存', '저장'],
  cancel: ['Отмена', 'Cancel', '取消', '취소'],
  query: ['Поиск по записям', 'Search entries', '搜索记录', '기록 검색'],
  origin: ['Источник', 'Source', '来源', '출처'],
  all: ['Все сообщения', 'All messages', '所有消息', '모든 메시지'],
  refresh: ['Обновить', 'Refresh', '刷新', '새로 고침'],
  clear: ['Очистить журнал', 'Clear journal', '清空日志', '기록 모두 삭제'],
  empty: [
    'Выберите «В черновик» у сообщения, проверьте текст и сохраните решение.',
    'Choose “Create draft” on a message, review it and save your decision.',
    '点击消息旁的“创建草稿”，核对文本后保存决策。',
    '메시지에서 ‘초안 만들기’를 선택하고 내용을 검토한 후 결정을 저장하세요.'
  ],
  none: ['Таких записей нет.', 'No matching entries.', '没有匹配的记录。', '일치하는 기록이 없습니다.'],
  revision: ['Версия', 'Version', '版本', '버전'],
  confirmed: ['Подтверждено вручную', 'Confirmed manually', '手动确认', '직접 확인'],
  expires: ['Удалится', 'Expires', '到期时间', '만료'],
  edit: ['Изменить', 'Edit', '编辑', '수정'],
  export: ['Экспорт JSON', 'Export JSON', '导出 JSON', 'JSON 내보내기'],
  delete: ['Удалить', 'Delete', '删除', '삭제'],
  exportWarning: [
    'Отдельный файл JSON будет содержать открытый текст. Очистка журнала не удалит этот файл.',
    'A separate JSON file will contain plain text. Clearing the journal will not delete the file.',
    '单独的 JSON 文件将包含明文。清空日志不会删除此文件。',
    '별도의 JSON 파일에 평문으로 저장됩니다. 기록을 지워도 파일은 남습니다.'
  ],
  deleteWarning: [
    'Удалить эту запись с ПК? Исходное сообщение останется в диалоге.',
    'Delete this entry from the PC? The original message will stay in the chat.',
    '从此电脑删除这条记录吗？原始消息将保留在聊天中。',
    '이 PC에서 이 기록을 삭제할까요? 원본 메시지는 대화에 남습니다.'
  ],
  clearWarning: [
    'Удалить все записи журнала и черновики с этого ПК? Восстановить их будет нельзя.',
    'Permanently delete all journal entries and drafts from this PC?',
    '永久删除此电脑上的所有日志记录和草稿吗？',
    '이 PC의 기록과 초안을 모두 삭제할까요? 복구할 수 없습니다.'
  ],
  working: ['Обновляю журнал…', 'Updating journal…', '正在更新日志…', '기록 업데이트 중…'],
  saved: ['Решение сохранено.', 'Decision saved.', '决策已保存。', '결정을 저장했습니다.'],
  exported: ['Файл JSON сохранён.', 'JSON file saved.', 'JSON 文件已保存。', 'JSON 파일을 저장했습니다.'],
  deleted: ['Запись удалена.', 'Entry deleted.', '记录已删除。', '기록을 삭제했습니다.'],
  cleared: ['Журнал очищен на этом ПК.', 'Journal cleared on this PC.', '已清空此电脑上的日志。', '이 PC의 기록을 모두 삭제했습니다.'],
  session: ['Сеанс Audit завершён.', 'Audit session ended.', 'Audit 会话已结束。', 'Audit 세션이 종료되었습니다.'],
  storage: [
    'Системное хранилище недоступно. Разблокируйте его и обновите журнал.',
    'System storage is unavailable. Unlock it and refresh the journal.',
    '系统存储不可用。请解锁后刷新日志。',
    '시스템 저장소를 사용할 수 없습니다. 잠금을 해제하고 기록을 새로 고치세요.'
  ],
  stale: [
    'Запись или исходное сообщение изменились либо недоступны. Обновите журнал.',
    'The entry or original message changed or is unavailable. Refresh the journal.',
    '记录或原始消息已更改或不可用。请刷新日志。',
    '기록이나 원본 메시지가 변경되었거나 사용할 수 없습니다. 기록을 새로 고치세요.'
  ],
  input: ['Проверьте текст и срок хранения.', 'Check the text and retention period.', '请检查文本和保留时间。', '내용과 보관 기간을 확인하세요.'],
  duplicate: ['Запись уже существует. Измените её в журнале.', 'This entry already exists. Edit it in the journal.', '记录已存在，请在日志中编辑。', '이미 있는 기록입니다. 기록에서 수정하세요.'],
  limit: ['Журнал заполнен. Удалите ненужные записи.', 'Journal full. Delete unused entries.', '日志已满，请删除不需要的记录。', '기록이 가득 찼습니다. 불필요한 기록을 삭제하세요.'],
  failed: ['Не удалось выполнить действие. Повторите попытку.', 'Could not complete the action. Try again.', '操作失败，请重试。', '작업을 완료하지 못했습니다. 다시 시도하세요.']
};

function add(parent, tag, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

function button(parent, op, action, style = 'secondary') {
  const node = add(parent, 'button', style);
  node.type = 'button';
  node.dataset.op = op;
  node.onclick = action;
  return node;
}

function field(parent, name, tag) {
  const label = add(parent, 'label');
  label.htmlFor = 'decisions-' + name;
  const caption = add(label, 'span');
  const input = add(label, tag);
  input.id = label.htmlFor;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.autocapitalize = 'off';
  input.setAttribute('autocorrect', 'off');
  return {caption, input};
}

export function mountDecisions(host, api) {
  let language = 1, generation, active = false;
  let journalLoaded = false;
  let revision = 0, pending = '', notice = '', requested = false;
  let entries = [], draft, confirmation, expiryTimer, storageUnavailable = false;
  const triggers = new Map();
  const t = key => labels[key][language];
  const dates = languages.map(locale => new Intl.DateTimeFormat(locale, {dateStyle:'medium',timeStyle:'short'}));
  const date = value => dates[language].format(new Date(value));
  host.hidden = true;
  host.classList.add('desktop-card');
  const panel = add(host, 'details');
  const heading = add(panel, 'summary');
  const body = add(panel, 'div', 'decisions-body');
  const vaultRow = add(body, 'div', 'decisions-vault');
  const intro = add(vaultRow, 'p', 'decisions-muted');
  const vault = button(vaultRow, 'obsidian', () => confirmAction('obsidian', null));
  const editor = add(body, 'div', 'decisions-editor');
  const source = add(editor, 'p', 'decisions-source');
  const warning = add(editor, 'p', 'decisions-warning');
  const text = field(editor, 'text', 'textarea');
  text.input.maxLength = maxLength;
  text.input.rows = 4;
  text.input.dir = 'auto';
  source.id = 'decisions-source';
  warning.id = 'decisions-warning';
  text.input.setAttribute('aria-describedby', source.id + ' ' + warning.id);
  const editorRow = add(editor, 'div', 'decisions-row');
  const retention = field(editorRow, 'days', 'select');
  for (const n of days) add(retention.input, 'option').value = n;
  const cancel = button(editorRow, 'cancel', cancelDraft, 'plain');
  const save = button(editorRow, 'save', saveDraft, '');
  const tools = add(body, 'div', 'decisions-row');
  const query = field(tools, 'query', 'input');
  query.input.type = 'search';
  query.input.maxLength = maxLength;
  const role = field(tools, 'role', 'select');
  for (const value of ['all','user','assistant']) add(role.input, 'option').value = value;
  const refresh = button(tools, 'refresh', () => request('list'));
  const status = add(body, 'p', 'decisions-status');
  status.setAttribute('role','status');
  const empty = add(body, 'p', 'decisions-muted');
  const list = add(body, 'ol');
  list.tabIndex = 0;
  const clearRow = add(body, 'div', 'decisions-footer');
  const clear = button(clearRow, 'clear', () => confirmAction('clear', null), 'plain');

  function origin(node, item) {
    node.dataset.role = item.role;
    node.textContent = t(item.role) + ' · ' + date(item.sourceAt);
  }

  function enableSave() {
    save.disabled = !!pending || !!confirmation || !draft || !text.input.value.trim() || text.input.value.length > maxLength;
  }

  function render() {
    host.lang = languages[language];
    heading.textContent = t('title');
    intro.textContent = t('intro');
    vault.textContent = t(journalLoaded && !entries.length ? 'startVault' : 'obsidian');
    vault.disabled = !journalLoaded || !!draft || !!pending || !!confirmation;
    for (const trigger of triggers.values()) {
      trigger.lang = host.lang;
      trigger.textContent = t('draft');
      trigger.hidden = !active;
      trigger.disabled = !!draft || !!pending || !!confirmation;
    }
    editor.hidden = !draft;
    if (draft) origin(source, draft);
    else { source.textContent = ''; delete source.dataset.role; }
    warning.textContent = draft?.shortened ? t('shortened') : '';
    text.caption.textContent = t(draft?.version != null ? 'editing' : 'text');
    retention.caption.textContent = t('retention');
    for (const opt of retention.input.options) {
      opt.textContent = opt.value === '1' ? t('day') : opt.value + (host.lang === 'ko' ? '' : ' ') + t('days');
    }
    cancel.textContent = t('cancel');
    save.textContent = t('save');
    cancel.disabled = text.input.disabled = retention.input.disabled = !!confirmation || (!!pending && pending !== 'list');
    enableSave();
    query.caption.textContent = t('query');
    role.caption.textContent = t('origin');
    for (const opt of role.input.options) opt.textContent = t(opt.value);
    refresh.textContent = t('refresh');
    clear.textContent = t('clear');
    refresh.disabled = !!pending || !!confirmation;
    clear.disabled = !!pending || !!confirmation || (!!draft && !storageUnavailable);
    clear.hidden = !entries.length && !storageUnavailable;
    clearRow.hidden = clear.hidden;
    query.input.disabled = role.input.disabled = !!confirmation;
    status.textContent = pending ? t('working') : notice && !confirmation ? t(notice) : '';
    if (!pending && !confirmation && notice.startsWith('vault')) status.textContent += ' ' + t('vaultHelp');
    renderList();
  }

  function renderList() {
    const top = list.scrollTop;
    list.replaceChildren();
    clearRow.querySelector('.decisions-confirm')?.remove();
    vaultRow.querySelector('.decisions-confirm')?.remove();
    const filter = query.input.value.trim().toLocaleLowerCase(host.lang);
    const now = Date.now();
    for (const [index,entry] of entries.entries()) {
      if (!(Date.parse(entry.expiresAt) > now)) continue;
      if (role.input.value !== 'all' && role.input.value !== entry.role) continue;
      if (!entry.text.toLocaleLowerCase(host.lang).includes(filter)) continue;
      const item = add(list, 'li', 'decisions-entry');
      item.value = index + 1;
      origin(add(item, 'p', 'decisions-source'), entry);
      const content = add(item, 'p', 'decisions-content');
      content.dir = 'auto';
      content.textContent = entry.text;
      const meta = add(item, 'div', 'decisions-meta decisions-muted');
      add(meta, 'span', 'decisions-version').textContent = t('revision') + ' ' + entry.version;
      const changed = add(meta, 'time');
      changed.dateTime = entry.updatedAt;
      changed.textContent = t('confirmed') + ' · ' + date(entry.updatedAt);
      const expiry = add(meta, 'time');
      expiry.dateTime = entry.expiresAt;
      expiry.textContent = t('expires') + ' · ' + date(entry.expiresAt);
      const row = add(item, 'div', 'decisions-row');
      for (const op of ['edit','export','delete']) {
        const action = button(row, op, () => {
          if (op === 'edit') startDraft(entry, true);
          else confirmAction(op, entry);
        }, op === 'delete' ? 'plain' : 'secondary');
        action.textContent = t(op);
        action.disabled = !!pending || !!draft || !!confirmation;
      }
      if (confirmation?.entry === entry) showWarning(item);
    }
    if (confirmation?.op === 'clear') showWarning(clearRow);
    if (confirmation?.op === 'obsidian') showWarning(vaultRow);
    empty.textContent = !list.childElementCount && !pending && !draft && (entries.length || !notice)
      ? t(entries.length ? 'none' : 'empty') : '';
    list.hidden = !list.childElementCount;
    list.setAttribute('aria-label', t('title'));
    list.scrollTop = top;
  }

  function showWarning(parent) {
    const ticket = confirmation;
    const {op, entry} = ticket;
    const prompt = add(parent, 'div', 'decisions-confirm');
    const note = add(prompt, 'div');
    const message = op === 'obsidian' && !entries.length ? 'emptyVault' : op + 'Warning';
    add(note, 'p').textContent = t(message).replace('{count}', entries.length);
    if (op === 'obsidian') add(note, 'p', 'decisions-warning').textContent = t('vaultPrivacy');
    note.id = 'decisions-confirm-message';
    const row = add(prompt, 'div', 'decisions-row');
    const dismiss = button(row, 'dismiss', dismissAction);
    const confirm = button(row, 'confirm', () => {
      if (confirmation !== ticket) return;
      if (op === 'obsidian') {
        if (entries.some(item => Date.parse(item.expiresAt) <= Date.now())) return expire();
        return request(op, {language:host.lang,versions:entries.map(({entryId,version})=>({entryId,version}))});
      }
      if (entry && !current(entry)) return;
      request(op, entry ? {sourceId:entry.sourceId, entryId:entry.entryId, version:entry.version} : {});
    }, '');
    dismiss.textContent = t('cancel');
    confirm.textContent = t(op === 'obsidian' ? 'chooseFolder' : op);
    for (const item of [dismiss,confirm]) item.setAttribute('aria-describedby', note.id);
  }

  function confirmAction(op, entry) {
    if (!active || pending || confirmation || (draft && op !== 'clear') || (entry && !current(entry))) return;
    if (op === 'obsidian' && !journalLoaded) return;
    confirmation = {op,entry};
    render();
    panel.querySelector('[data-op=dismiss]')?.focus();
  }

  function dismissAction() {
    const {entry,op} = confirmation;
    confirmation = undefined;
    render();
    if (entry) {
      const index = entries.indexOf(entry);
      const item = [...list.children].find(node => node.value === index + 1);
      (item?.querySelector('[data-op=' + op + ']') ?? list).focus();
    } else (op === 'obsidian' ? vault : clear).focus();
  }

  // Expiry applies to the rendered copy, including an editor or confirmation
  // left open when the device slept. Never depend on a refresh or network here.
  function expire() {
    clearTimeout(expiryTimer);
    const now = Date.now();
    const previousCount = entries.length;
    entries = entries.filter(entry => Date.parse(entry.expiresAt) > now);
    if (confirmation?.op === 'obsidian' && previousCount !== entries.length) {
      confirmation = undefined;
      notice = 'stale';
      journalLoaded = false;
    }
    // Missing rows during a wallet outage do not prove the entry was removed.
    // The original expiry still applies to an unsaved edit.
    if ((draft?.version != null && !validEdit(draft, now)) || (confirmation?.entry && !entries.includes(confirmation.entry))) {
      if (draft?.version != null) discardDraft();
      confirmation = undefined;
      notice = storageUnavailable ? 'storage' : 'stale';
    }
    const next = Math.min(draft?.expiresAt ? Date.parse(draft.expiresAt) : Infinity,
      ...entries.map(entry => Date.parse(entry.expiresAt)));
    if (Number.isFinite(next)) expiryTimer = setTimeout(expire, Math.min(next - now, 2147483647));
    render();
  }

  function present(entry) {
    return entries.some(row => row.entryId === entry.entryId && row.sourceId === entry.sourceId && row.version === entry.version);
  }

  function validEdit(entry, now) {
    // A retry still carries the original id and version for the main process
    // to revalidate against storage. Never infer a new version from a failure.
    return Date.parse(entry.expiresAt) > now && (present(entry) || (storageUnavailable && entry === draft));
  }

  function current(entry) {
    if (validEdit(entry, Date.now())) return true;
    expire();
    return false;
  }

  function startDraft(entry, editing = false) {
    if (!active || pending || draft || confirmation || (editing && !current(entry))) return;
    const {sourceId,role,sourceAt,entryId,version,expiresAt} = entry;
    draft = editing ? {sourceId,role,sourceAt,entryId,version,expiresAt}
      : {sourceId,role,sourceAt,shortened:entry.text.length > maxLength};
    const duration = Math.round((Date.parse(entry.expiresAt) - Date.parse(entry.updatedAt)) / 86400000);
    retention.input.value = String(editing && days.includes(duration) ? duration : 7);
    text.input.value = entry.text.slice(0,maxLength).replace(/[\uD800-\uDBFF]$/, '');
    notice = '';
    panel.open = true;
    render();
    text.input.focus();
  }

  function discardDraft() {
    text.input.value = '';
    retention.input.value = '7';
    draft = undefined;
  }

  function cancelDraft() {
    const trigger = draft && triggers.get(draft.sourceId);
    discardDraft();
    render();
    (trigger?.isConnected ? trigger : heading).focus();
  }

  function saveDraft() {
    if (!draft || save.disabled) return;
    const data = {sourceId:draft.sourceId, text:text.input.value, days:Number(retention.input.value)};
    if (draft.version != null) {
      if (current(draft)) request('edit', {...data,entryId:draft.entryId,version:draft.version});
    } else request('save', data);
  }

  // Called before chat history replaces its articles, including background refreshes.
  function detach() {
    for (const item of triggers.values()) {
      item.onclick = null;
      item.remove();
    }
    triggers.clear();
  }

  function reset({keepTriggers = false} = {}) {
    ++revision;
    clearTimeout(expiryTimer);
    if (!keepTriggers) detach();
    panel.open = false;
    entries = [];
    discardDraft();
    confirmation = undefined;
    requested = storageUnavailable = false;
    journalLoaded = false;
    role.input.value = 'all';
    query.input.value = pending = notice = '';
    render();
  }

  async function request(op, data = {}) {
    if (!active || pending) return;
    const ticket = ++revision;
    pending = op;
    requested = true;
    confirmation = undefined;
    notice = '';
    render();
    let result;
    try { result = await api.decisions({generation, op, ...data}); }
    catch { result = {ok:false, code:'failed'}; }
    if (ticket !== revision) return;
    pending = '';
    if (result?.ok && Array.isArray(result.entries)) {
      journalLoaded = true;
      storageUnavailable = false;
      entries = result.entries;
      if (op === 'save' || op === 'edit' || op === 'clear') {
        discardDraft();
        query.input.value = '';
        role.input.value = 'all';
        list.scrollTop = 0;
      }
      notice = {save:'saved',edit:'saved',delete:'deleted',export:'exported',clear:'cleared'}[op] || '';
      if (op === 'obsidian') {
        switch (result.opened) {
          case 'requested': notice = 'vaultRequested'; break;
          case 'choose': notice = 'vaultChoose'; break;
          case 'folder': notice = 'vaultFolder'; break;
          case 'saved': notice = 'vaultSaved'; break;
          default: notice = 'failed';
        }
      }
    } else {
      const code = result?.code;
      if (op === 'list' || code === 'storage' || code === 'stale') journalLoaded = false;
      if (code === 'session') {
        active = false;
        host.hidden = true;
        reset({keepTriggers:true});
        return;
      }
      if (code === 'storage') {
        entries = [];
        storageUnavailable = true;
      }
      if (code === 'stale') {
        entries = entries.filter(entry => entry.sourceId !== data.sourceId);
        discardDraft();
      }
      if (code !== 'cancelled') notice = ['session','storage','stale','input','limit','duplicate'].includes(code) ? code : 'failed';
    }
    expire();
    if (panel.open && op === 'obsidian') (vault.disabled ? refresh : vault).focus();
    else if (panel.open && op !== 'list') (draft ? text.input : list.hidden ? heading : list).focus();
  }

  function attach(article, message) {
    if (!message || !['user','assistant'].includes(message.role) || typeof message.text !== 'string' ||
      !Number.isFinite(Date.parse(message.at))) return;
    const {id,role,at,text} = message;
    triggers.get(id)?.remove();
    const trigger = button(article, 'draft', () => {
      if (triggers.get(id) === trigger) startDraft({sourceId:id,role,sourceAt:at,text});
    }, 'plain decisions-draft');
    trigger.setAttribute('aria-controls', host.id);
    trigger.lang = host.lang;
    trigger.textContent = t('draft');
    trigger.hidden = !active;
    trigger.disabled = !!draft || !!pending || !!confirmation;
    triggers.set(id,trigger);
  }

  panel.ontoggle = () => {
    if (panel.open && active && !requested) request('list');
    if (!panel.open && confirmation) {
      confirmation = undefined;
      render();
    }
  };
  panel.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing || !panel.open || pending) return;
    event.preventDefault();
    event.stopPropagation();
    if (confirmation) dismissAction();
    else if (draft) cancelDraft();
    else { panel.open = false; heading.focus(); }
  };
  text.input.oninput = enableSave;
  query.input.oninput = role.input.onchange = () => {
    list.scrollTop = 0;
    renderList();
  };
  document.addEventListener('visibilitychange', () => {
    if (active && !document.hidden && (entries.length || draft?.expiresAt)) expire();
  });
  return {attach, detach, cleared:reset, update({visible, generation:next, language:locale}) {
    const show = visible === true && Number.isSafeInteger(next);
    const index = languages.indexOf(languages.includes(locale) ? locale : 'en');
    if (show === active && generation === next && index === language) return;
    // Unchanged chat history is not rendered again after a token refresh.
    // Retain hidden buttons only for the same login, never across accounts.
    if (Number.isSafeInteger(generation) && generation !== next) reset();
    else if (active && !show) reset({keepTriggers:true});
    active = show;
    host.hidden = !show;
    generation = next;
    language = index;
    render();
  }};
}
