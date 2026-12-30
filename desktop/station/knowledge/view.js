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
  openVault: ['Открыть в Obsidian', 'Open in Obsidian', '在 Obsidian 中打开', 'Obsidian에서 열기'],
  openNote: ['Открыть заметку', 'Open note', '打开笔记', '노트 열기'],
  opening: ['Открываем Obsidian…', 'Opening Obsidian…', '正在打开 Obsidian…', 'Obsidian을 여는 중…'],
  requested: ['Запрос передан в Obsidian.', 'Sent the open request to Obsidian.', '已向 Obsidian 发送打开请求。', 'Obsidian에 열기 요청을 보냈습니다.'],
  choose: [
    'В Obsidian выберите «Открыть папку как хранилище» и укажите показанную папку.',
    'In Obsidian, choose “Open folder as vault” and select the folder shown.',
    '请在 Obsidian 中选择“打开本地仓库”，然后选中显示的文件夹。',
    'Obsidian에서 “폴더를 보관함으로 열기”를 선택하고 표시된 폴더를 지정하세요.'
  ],
  reveal: [
    'Obsidian недоступен. Откройте показанную папку в нём как хранилище. Поиск Audit работает и без редактора.',
    'Obsidian is unavailable. Open the folder shown as a vault in Obsidian. Audit search also works without an editor.',
    '无法打开 Obsidian。可稍后将显示的文件夹作为仓库打开。Audit 搜索不需要安装编辑器。',
    'Obsidian을 열 수 없습니다. 표시된 폴더를 보관함으로 여세요. 편집기 없이도 Audit에서 검색할 수 있습니다.'
  ],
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
  prepareSemantic: ['По смыслу', 'By meaning', '语义搜索', '의미로 검색'],
  semantic: ['Искать в LM Studio', 'Search in LM Studio', '在 LM Studio 中搜索', 'LM Studio에서 검색'],
  cancel: ['Отмена', 'Cancel', '取消', '취소'],
  preparing: ['Готовлю фрагменты для просмотра…', 'Preparing excerpts for review…', '正在准备片段供您查看…', '미리 볼 발췌문을 준비하는 중…'],
  ranking: ['Сравниваю фрагменты в LM Studio…', 'Comparing excerpts in LM Studio…', '正在 LM Studio 中比较片段…', 'LM Studio에서 발췌문 비교 중…'],
  preview: ['Проверьте фрагменты', 'Review excerpts', '请核对片段', '발췌문 검토'],
  semanticSources: ['Совпадения по смыслу', 'Matches by meaning', '语义匹配结果', '의미 검색 결과'],
  textSources: ['Совпадения по тексту', 'Text matches', '文本匹配结果', '텍스트 검색 결과'],
  semanticConsent: [
    'После подтверждения локальная модель эмбеддингов LM Studio (127.0.0.1:1234) получит вопрос и показанные фрагменты. Пути и метаданные не передаются. Audit не сохраняет этот запрос и фрагменты на диске.',
    'After you confirm, the local embedding model in LM Studio (127.0.0.1:1234) receives your question and the excerpts shown. Audit does not send paths or metadata, or save this query or these excerpts to disk.',
    '确认后，本机 LM Studio（127.0.0.1:1234）的嵌入模型将收到问题和所示片段。不会发送路径或元数据。Audit 不会将本次查询或片段保存到磁盘。',
    '확인하면 이 PC의 LM Studio(127.0.0.1:1234) 임베딩 모델에 질문과 표시된 발췌문을 보냅니다. 경로와 메타데이터는 보내지 않습니다. Audit은 이 질문과 발췌문을 디스크에 저장하지 않습니다.'
  ],
  limitedPassages: [
    'Поиск по смыслу охватывает только часть заметок.',
    'Search by meaning covers only part of your notes.',
    '语义搜索仅覆盖部分笔记。',
    '일부 노트만 의미 검색 대상에 포함됩니다.'
  ],
  checked: ['Фрагменты сверены с файлами', 'Excerpts checked against files', '已对照片段与文件', '파일과 발췌문 대조 완료'],
  copies: ['Копий', 'Copies', '副本数', '사본 수'],
  review: [
    'Даты или время различаются. Сверьте источники.',
    'Dates or times differ. Check the sources.',
    '日期或时间不一致，请核对来源。',
    '날짜 또는 시간이 다릅니다. 출처를 확인하세요.'
  ],
  noSemantic: [
    'Подходящих фрагментов нет. Попробуйте поиск по тексту.',
    'No relevant excerpts found. Try a text search.',
    '未找到相关片段，请尝试文本搜索。',
    '관련 발췌문이 없습니다. 텍스트 검색을 시도하세요.'
  ],
  fallback: ['Выполнен поиск по тексту.', 'Text search was used.', '已改用文本搜索。', '텍스트 검색을 사용했습니다.'],
  embedding: [
    'Поиск по смыслу недоступен. Проверьте, что в LM Studio загружена ровно одна модель эмбеддингов.',
    'Search by meaning is unavailable. Check that exactly one embedding model is loaded in LM Studio.',
    '语义搜索不可用。请确认 LM Studio 已加载且仅加载了一个嵌入模型。',
    '의미 검색을 사용할 수 없습니다. LM Studio에서 임베딩 모델이 하나만 로드되어 있는지 확인하세요.'
  ],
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
  useSource: ['Для ответа', 'Use for answer', '用于回答', '답변에 사용'],
  chooseSources: [
    'Выберите от одного до трёх фрагментов для ответа.',
    'Choose one to three excerpts for your answer.',
    '请选择一至三个片段用于回答。',
    '답변에 사용할 발췌문을 1~3개 선택하세요.'
  ],
  selectionLimit: [
    'Чтобы выбрать другой фрагмент, снимите одну из трёх отметок.',
    'Clear one of the three selections to choose a different excerpt.',
    '要选择其他片段，请先取消勾选其中一个。',
    '다른 발췌문을 선택하려면 세 항목 중 하나를 해제하세요.'
  ],
  disclosure: [
    'По этой кнопке локальная модель LM Studio (127.0.0.1:1234) получит вопрос и фрагменты {refs}.',
    'This button sends your question and excerpts {refs} to local LM Studio (127.0.0.1:1234).',
    '点击此按钮后，问题和片段 {refs} 将发送至本机 LM Studio（127.0.0.1:1234）。',
    '이 버튼을 누르면 질문과 발췌문 {refs}을 로컬 LM Studio(127.0.0.1:1234)로 전송합니다.'
  ],
  citations: ['Источники ответа','Sources cited','回答引用的来源','답변의 출처'],
  showCitation: ['Показать фрагмент','Show excerpt','查看片段','발췌문 보기'],
  insufficient: [
    'Модель не нашла ответа в выбранных фрагментах. Уточните вопрос или выберите другие записи.',
    'The model couldn’t find the answer in these excerpts. Try selecting other notes.',
    '模型未在选中的片段中找到答案。请选择其他笔记。',
    '모델이 선택한 발췌문에서 답을 찾지 못했습니다. 다른 노트를 선택해 보세요.'
  ],
  invalidAnswer: [
    'Не удалось проверить ответ и ссылки на фрагменты. Можно свериться с заметками или уточнить вопрос.',
    'The answer and its references could not be verified. Check the notes or rephrase the question.',
    '无法核实回答及其引用。请查看笔记或重新提问。',
    '답변과 출처를 확인할 수 없습니다. 노트를 확인하거나 질문을 바꿔 보세요.'
  ],
  disagreement: [
    'В записях расходятся даты или время. Модель не отразила все версии. Сравните отмеченные фрагменты.',
    'These notes give different dates or times. The model left out a version. Compare the marked excerpts.',
    '所选笔记的日期或时间不一致。模型遗漏了部分版本，请对照标出的片段。',
    '노트의 날짜나 시간이 서로 다릅니다. 모델이 일부 기록을 인용하지 않았습니다. 표시된 발췌문을 비교하세요.'
  ],
  unverifiedNumber: [
    'Ответ скрыт. Не удалось сверить числа со ссылками на заметки. Проверьте выбранные фрагменты.',
    'Answer hidden. Check the numbers in the selected excerpts and try again.',
    '回答已隐藏。请核对所选片段中的数字，然后重试。',
    '답변을 숨겼습니다. 선택한 발췌문의 숫자를 확인하고 다시 시도하세요.'
  ],
  answer: ['Что нашла LM Studio', 'What LM Studio found', 'LM Studio 的查找结果', 'LM Studio 검색 결과'],
  credentials: ['Ключ LM Studio', 'LM Studio key', 'LM Studio 密钥', 'LM Studio 키'],
  tokenLabel: ['Ключ API для 127.0.0.1:1234', 'API key for 127.0.0.1:1234', '127.0.0.1:1234 的 API 密钥', '127.0.0.1:1234 API 키'],
  persist: ['Запомнить в системном хранилище', 'Remember in system key storage', '保存在系统密钥库中', '시스템 키 저장소에 저장'],
  useToken: ['Применить на этот сеанс', 'Use for this session', '仅本次使用', '이번 세션에만 사용'],
  saveToken: ['Сохранить ключ', 'Save key', '保存密钥', '키 저장'],
  removeToken: ['Забыть ключ', 'Forget key', '忘记密钥', '키 삭제'],
  tokenPending: ['Обновляю ключ…', 'Updating key…', '正在更新密钥…', '키 업데이트 중…'],
  temporary: ['Ключ задан на этот сеанс.', 'Key set for this session.', '密钥仅在本次会话中有效。', '이번 세션에 사용할 키를 설정했습니다.'],
  saved: ['Ключ сохранён в системном хранилище.', 'Key saved in system key storage.', '密钥已保存至系统密钥库。', '시스템 키 저장소에 키를 저장했습니다.'],
  removed: ['Ключ LM Studio удалён.', 'LM Studio key removed.', '已删除 LM Studio 密钥。', 'LM Studio 키를 삭제했습니다.'],
  auth: [
    'LM Studio отклонила запрос. Введите действующий ключ API и повторите попытку.',
    'LM Studio denied access. Enter a valid API key and try again.',
    'LM Studio 拒绝访问。请输入有效的 API 密钥，然后重试。',
    'LM Studio가 요청을 거부했습니다. 유효한 API 키를 입력하고 다시 시도하세요.'
  ],
  storage: [
    'Системное хранилище недоступно. Можно ввести ключ заново и применить его только на этот сеанс.',
    'System key storage is unavailable. You can re-enter the key and use it for this session only.',
    '系统密钥库不可用。您可以重新输入密钥，选择仅本次使用。',
    '시스템 키 저장소를 사용할 수 없습니다. 키를 다시 입력하고 이번 세션에만 사용할 수 있습니다.'
  ],
  token: ['Проверьте формат ключа API.', 'Check the API key format.', '请检查 API 密钥格式。', 'API 키 형식을 확인하세요.'],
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

const progress = {select:'reading', refresh:'reading', openVault:'opening', openNote:'opening', search:'finding', ask:'asking', forget:'clearing',
  setToken:'tokenPending', removeToken:'tokenPending', prepareSemantic:'preparing', semantic:'ranking'};

function element(tag, parent, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

// Path data is part of the application. Note text is always inserted as plain text.
function drawing(parent, viewBox, name) {
  function add(tag, attributes) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key,value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }
  const svg = add('svg', {viewBox, class:name, fill:'none', stroke:'currentColor',
    'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true', focusable:'false'});
  parent.append(svg);
  return (d,attrs={})=>svg.append(add('path',{d,...attrs}));
}

function bookArt(parent) {
  const path = drawing(parent,'0 0 252 118','knowledge-art');
  path('M7 95 Q24 85 60 79 T135 64 M197 45 Q216 38 248 37 M19 45 Q75 53 89 73 T220 67', {opacity:'.36'});
  path('M102 95 A58 58 0 1 1 209 71 M110 88 A49 49 0 1 1 199 67', {opacity:'.4'});
  path('M83 64 Q116 61 147 85 L147 104 Q119 91 83 92 Z M147 85 Q175 61 214 61 L214 92 Q181 90 147 104 Z',
    {class:'knowledge-leaves','stroke-width':'1.4'});
  path('M77 72 L77 96 Q119 94 147 108 Q180 94 220 96 L220 72 M88 86 Q112 84 134 94 M204 82 Q177 85 159 94 M92 72 Q116 72 133 84 M199 70 Q178 72 161 84');
  path('M147 13 C148 31 155 40 170 43 C154 45 148 55 147 70 C144 55 140 46 123 43 C140 39 144 32 147 13 Z M147 32 L152 43 L147 52 L142 43 Z',
    {fill:'currentColor', 'fill-rule':'evenodd', class:'knowledge-star'});
  path('M63 39 l1 5 5 1 -5 1 -1 5 -1 -5 -5 -1 5 -1 Z M201 14 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 Z M109 27l1 3 3 1 -3 1 -1 3 -1 -3 -3 -1 3 -1 Z M229 63l1 4 4 1 -4 1 -1 4 -1 -4 -4 -1 4 -1 Z',
    {fill:'currentColor',class:'knowledge-sparks'});
}

function action(node, label, icon) {
  if (!node.lastElementChild) {
    drawing(node,'0 0 24 24','knowledge-icon')(icon,{'stroke-width':'1.8'});
    element('span', node);
  }
  node.lastElementChild.textContent = label;
}

export function mountKnowledge(host, api) {
  let language, generation, active = false, requestId = 0, editId = 0;
  let index = null, results = [], pending = '', message = '', searched = '';
  let checkedAt, mode = 'sources', limited = false, fallbackNotice = false;
  const t = key => labels[key][language];
  host.classList.add('desktop-card');
  host.setAttribute('aria-labelledby', 'knowledge-title');
  const heading = element('div',host,'knowledge-heading');
  bookArt(heading);
  const title = element('h2', heading);
  title.id = 'knowledge-title';
  const intro = element('p', host, 'knowledge-muted');
  const summary = element('div',heading,'knowledge-counts');
  const folder = element('bdi', summary, 'knowledge-folder');
  const stats = element('p', summary, 'knowledge-muted');
  const controls = element('div', host, 'knowledge-row knowledge-actions');
  function button(op, parent, style = 'secondary') {
    const node = element('button', parent, style);
    node.type = op === 'search' ? 'submit' : 'button';
    node.dataset.op = op;
    if (op !== 'search') node.onclick = () => run(op);
    return node;
  }
  const select = button('select', controls);
  const vault = button('openVault', controls);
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
  const prepare = button('prepareSemantic', row);
  const keys = element('details', host, 'knowledge-credentials');
  const keyMenu = element('summary', keys);
  const keyLabel = element('label', keys);
  const token = element('input', keys);
  token.id = 'knowledge-token';
  keyLabel.htmlFor = token.id;
  token.type = 'password';
  token.maxLength = 2049; // Reject overlong pastes instead of silently accepting a 2048-character prefix.
  token.autocomplete = 'off';
  token.spellcheck = false;
  token.autocapitalize = 'off';
  token.setAttribute('autocorrect', 'off');
  const keyChoice = element('label', keys, 'knowledge-persist');
  const persist = element('input', keyChoice);
  persist.type = 'checkbox';
  persist.id = 'knowledge-persist';
  persist.autocomplete = 'off';
  const remember = element('span', keyChoice);
  const keyActions = element('div', keys, 'knowledge-row');
  const applyKey = button('setToken', keyActions);
  const forgetKey = button('removeToken', keyActions, 'plain');
  const feedback = element('p', host, 'knowledge-status');
  feedback.setAttribute('role', 'status');
  feedback.id = 'knowledge-status';
  token.setAttribute('aria-describedby', feedback.id);
  const evidence = element('div', host, 'knowledge-evidence');
  const evidenceBar = element('div',evidence,'knowledge-evidence-bar');
  const sources = element('h3', evidenceBar);
  sources.id = 'knowledge-sources';
  const scope = element('p', evidenceBar, 'knowledge-muted');
  scope.id = 'knowledge-scope';
  const selection = element('p', evidence, 'knowledge-selection');
  selection.id = 'knowledge-selection';
  const question = element('bdi', evidence, 'knowledge-question');
  const consent = element('p', evidence, 'knowledge-muted');
  consent.id = 'knowledge-consent';
  const list = element('ol', evidence);
  list.tabIndex = 0;
  list.setAttribute('aria-labelledby', sources.id);
  const confirmSearch = element('div', evidence, 'knowledge-row');
  const cancel = button('cancelSemantic', confirmSearch, 'plain');
  const semantic = button('semantic', confirmSearch, '');
  semantic.setAttribute('aria-describedby', consent.id + ' ' + scope.id);
  const send = element('div', evidence, 'knowledge-row');
  const disclosure = element('p', send, 'knowledge-muted');
  disclosure.id = 'knowledge-disclosure';
  disclosure.setAttribute('aria-live','polite');
  const ask = button('ask', send);
  ask.setAttribute('aria-describedby', disclosure.id);
  const reply = element('div', evidence, 'knowledge-reply');
  reply.setAttribute('aria-live', 'polite');
  const replyTitle = element('h3', reply);
  const answer = element('p', reply);
  const citations = element('div', evidence, 'knowledge-citations');
  citations.setAttribute('role','group');
  const citedTitle = element('span', citations);
  citedTitle.id = 'knowledge-cited-title';
  citations.setAttribute('aria-labelledby',citedTitle.id);

  const choices = () => [...list.querySelectorAll('input[data-source]')];
  const positions = () => choices().filter(box=>box.checked).map(box=>Number(box.dataset.source));

  function renderKeyActions() {
    applyKey.textContent = t(persist.checked ? 'saveToken' : 'useToken');
    applyKey.disabled = !!pending || !token.value;
  }
  function discardKey() {
    token.value = '';
    persist.checked = false;
    renderKeyActions();
  }
  function closeKeys() {
    keys.open = false;
    discardKey();
  }
  token.oninput = persist.onchange = renderKeyActions;
  keys.onkeydown = event => {
    if (event.key === 'Escape' && keys.open) {
      event.preventDefault();
      event.stopPropagation();
      closeKeys();
      keyMenu.focus();
    }
  };
  // Switching desktop screens hides an ancestor without changing the owner.
  const visibility = new MutationObserver(() => {
    if (!keys.open || host.closest('[hidden]')) closeKeys();
  });
  visibility.observe(keys, {attributes:true, attributeFilter:['open']});
  for (let node = host; node; node = node.parentElement) {
    visibility.observe(node, {attributes:true, attributeFilter:['hidden']});
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeKeys(); });
  window.addEventListener('pagehide', closeKeys);

  function render() {
    host.lang = languages[language];
    title.textContent = t('title');
    intro.textContent = t('intro');
    intro.hidden = !!index;
    folder.textContent = index?.folder || '';
    summary.hidden = !index;
    host.dataset.busy = pending;
    stats.textContent = index ? [
      index.count ? t('notes') + ' ' + index.count : t('empty'),
      index.skipped && t('skipped') + ' ' + index.skipped,
      index.truncated && t('limited')
    ].filter(Boolean).join(' · ') : '';
    action(select,t(index ? 'change' : 'select'),'M2 7V5q0-1 1-1h6l2 3h10v12H2Z M3 10h17');
    action(vault,t('openVault'),'M3 19V5q5-2 9 1q4-3 9-1v14q-4-2-9 1q-5-3-9-1Z M12 6v14');
    vault.hidden = !index;
    vault.disabled = !!pending;
    for (const note of list.querySelectorAll('[data-op=openNote]')) {
      action(note,t('openNote'),'M14 4h6v6 M20 4 10 14 M11 5H5v14h14v-6');
      note.title = t('openVault');
      note.disabled = !!pending;
    }
    action(refresh,t('refresh'),'M20 6v5h-5 M4 18v-5h5 M19 10a7.5 7.5 0 0 0-14-2 M5 14a7.5 7.5 0 0 0 14 2');
    forget.textContent = t('forget');
    forget.title = t('forgetHint');
    select.disabled = refresh.disabled = !!pending;
    refresh.hidden = !index;
    forget.hidden = !index && pending !== 'select';
    forget.disabled = pending === 'forget';
    form.hidden = !index?.count;
    input.disabled = ['select','refresh','forget'].includes(pending);
    label.textContent = t('question');
    input.placeholder = t('example');
    action(search,t('search'),'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6');
    action(prepare,t('prepareSemantic'),'M11 3 Q12 11 20 12 Q12 13 11 21 Q10 13 2 12 Q10 11 11 3Z M19 2v5 M16.5 4.5h5');
    search.disabled = prepare.disabled = !!pending || !input.value.trim();
    keyMenu.textContent = t('credentials');
    keyLabel.textContent = t('tokenLabel');
    remember.textContent = t('persist');
    forgetKey.textContent = t('removeToken');
    token.disabled = persist.disabled = forgetKey.disabled = !!pending;
    renderKeyActions();
    feedback.textContent = pending ? t(progress[pending]) : message ? t(message) : '';
    if (fallbackNotice && mode === 'textSources') {
      feedback.textContent += ' ' + t('fallback') + (results.length ? '' : ' ' + t('none'));
    }
    evidence.hidden = !results.length;
    const preview = mode === 'preview';
    sources.textContent = t(mode) + (preview ? ' · ' + results.length : '');
    const stamp = checkedAt && new Intl.DateTimeFormat(languages[language], {
      dateStyle:'short', timeStyle:'medium'
    }).format(checkedAt);
    scope.textContent = [limited && t('limitedPassages'), stamp && t('checked') + ' · ' + stamp]
      .filter(Boolean).join(' ');
    question.hidden = !preview;
    question.textContent = preview ? searched : '';
    consent.textContent = preview ? t('semanticConsent') : '';
    const selected = positions();
    const full = selected.length === 3 && results.length > 3;
    selection.hidden = preview;
    selection.textContent = preview ? '' : t(full ? 'selectionLimit' : 'chooseSources');
    list.setAttribute('aria-describedby', (preview ? consent.id : selection.id) + ' ' + scope.id);
    for (const box of choices()) {
      box.disabled = !!pending || (!box.checked && full);
      box.setAttribute('aria-label', t('useSource') + ' [' + (Number(box.dataset.source)+1) + ']');
      box.title = t(!box.checked && full ? 'selectionLimit' : 'useSource');
    }
    confirmSearch.hidden = !preview;
    semantic.textContent = t('semantic');
    cancel.textContent = t('cancel');
    cancel.disabled = semantic.disabled = !!pending;
    send.hidden = preview;
    for (const badge of list.querySelectorAll('[data-copies]')) {
      badge.textContent = t('copies') + ' · ' + badge.dataset.copies;
    }
    for (const note of list.querySelectorAll('.knowledge-review')) note.textContent = t('review');
    for (const node of list.querySelectorAll('[data-relation-label]')) {
      const label = t(node.dataset.relationLabel);
      if (node.textContent !== label) node.textContent = label;
    }
    action(ask,t('ask'),'M4 5h16v12h-9l-5 4v-4H4Z M8 10h8 M8 13h5');
    ask.disabled = !!pending || !selected.length;
    const refs = selected.map(i => '[' + (i + 1) + ']').join(', ');
    disclosure.textContent = refs ? t('disclosure').replace('{refs}', refs) : '';
    replyTitle.textContent = t('answer');
    reply.hidden = !answer.textContent;
    citations.hidden = reply.hidden || citations.childElementCount === 1;
    citedTitle.textContent = t('citations');
    for (const button of citations.querySelectorAll('button')) {
      button.disabled = !!pending;
      button.setAttribute('aria-label',t('showCitation')+' '+button.textContent);
    }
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

  function clearAnswer() {
    answer.textContent = '';
    citations.replaceChildren(citedTitle);
  }

  // Model output stays text. Only a selected row in the current preview can
  // become a shortcut. Jumping inside the list never opens a file or sends IPC.
  function showAnswer(text) {
    clearAnswer();
    answer.textContent = text;
    const available = new Set(positions());
    for (const match of text.matchAll(/\[([1-5])\]/g)) {
      const index = Number(match[1])-1;
      const row = list.children[index];
      if (!row || !available.delete(index)) continue;
      const jump = element('button',citations,'secondary');
      jump.type = 'button';
      jump.dataset.citation = match[1];
      jump.textContent = match[0]+' ';
      element('bdi',jump).textContent = results[index].title;
      jump.onclick = () => {
        if (pending || !jump.isConnected || !row.isConnected) return;
        row.tabIndex = -1;
        row.focus({preventScroll:true});
        row.scrollIntoView({block:'nearest'});
      };
    }
  }

  function showResults(items, query = '', kind = 'sources', truncated = false) {
    fallbackNotice = false;
    mode = kind;
    checkedAt = items.length && mode !== 'preview' ? new Date() : undefined;
    limited = truncated;
    searched = query;
    results = items;
    list.replaceChildren();
    list.scrollTop = 0;
    clearAnswer();
    items.forEach(({title, path, excerpt, line, relations, duplicates, review}, i) => {
      const item = element('li', list);
      const ref = element(mode === 'preview' ? 'span' : 'label', item, 'knowledge-ref');
      ref.textContent = '[' + (i + 1) + ']';
      const name = element('bdi', item, 'knowledge-name');
      name.id = 'knowledge-source-' + i;
      name.textContent = title;
      if (mode !== 'preview') {
        const box = element('input', ref);
        box.type = 'checkbox';
        box.dataset.source = String(i);
        // Similarity alone does not establish evidence. After a semantic search
        // or a fallback the owner always picks the excerpts explicitly.
        box.checked = mode === 'sources' && i < 3;
        box.setAttribute('aria-describedby',name.id + ' ' + selection.id);
        box.onchange = () => {
          if (!box.isConnected || pending) return;
          clearAnswer();
          message = '';
          render();
        };
      }
      const location = element('div', item, 'knowledge-path');
      element('bdi', location).textContent = path + ':' + line;
      if (duplicates > 0) element('span', location, 'knowledge-copies').dataset.copies = duplicates;
      element('p', item).textContent = excerpt;
      if (review && mode !== 'preview') element('p', item, 'knowledge-review');
      if (mode !== 'preview') {
        const tools = element('div',item,'knowledge-note-actions');
        if (relations) showRelations(tools,name,relations);
        const note = button('openNote', tools, 'plain');
        note.setAttribute('aria-describedby',name.id);
        note.onclick = () => { if (note.isConnected) run('openNote',i); };
      }
    });
  }

  function reset() {
    requestId++;
    editId++;
    index = null;
    input.value = '';
    pending = message = '';
    closeKeys();
    showResults([]);
  }

  // The key stays out of long-lived request state, even while the system store is busy.
  function invoke(payload, save) {
    if (payload.op !== 'setToken') return api.knowledge(payload);
    try { return api.knowledge({...payload, token:token.value, persist:save}); }
    finally { discardKey(); }
  }

  async function run(op, position) {
    if (!active || host.closest('[hidden]') || (pending && op !== 'forget')) return;
    if (op === 'cancelSemantic') {
      if (mode === 'preview') {
        showResults([]);
        message = '';
        render();
        input.focus();
      }
      return;
    }
    const keyAction = op === 'setToken' || op === 'removeToken';
    if (keyAction && !keys.open) return;
    fallbackNotice = false;
    const save = persist.checked;
    if (op !== 'setToken') discardKey();
    else if (!token.value || token.value.length > 2048) {
      discardKey();
      message = 'token';
      render();
      token.focus();
      return;
    }
    if (op === 'ask' || op === 'semantic') {
      if (!results.length || searched !== input.value.trim() || (op === 'semantic') !== (mode === 'preview')) return;
    }
    const payload = {op, generation};
    if (op === 'ask') {
      payload.positions = positions();
      if (!payload.positions.length || payload.positions.length > 3) return;
    }
    if (op === 'openVault' || op === 'openNote') payload.language = host.lang;
    if (op === 'openNote') payload.position = position;
    if (['search', 'ask', 'prepareSemantic', 'semantic'].includes(op)) {
      payload.query = input.value.trim();
      if (!payload.query || !index?.count) return;
    }
    if (op === 'forget') reset();
    const edit = editId;
    const current = ++requestId;
    pending = op;
    message = '';
    if (op === 'search' || op === 'prepareSemantic') showResults([]);
    if (op === 'ask') clearAnswer();
    render();
    let result;
    try { result = await invoke(payload, save); }
    catch { result = {ok:false, code:'failed'}; }
    if (current !== requestId) return;
    pending = '';
    if (edit !== editId && payload.query && result?.code !== 'session') return render();
    const fallback = op === 'semantic' && result?.ok && ['embedding','auth','storage'].includes(result.fallback)
      ? result.fallback : '';
    const keyError = ['auth','storage','token'].includes(result?.ok ? fallback : result?.code);
    if (keyError && !host.closest('[hidden]') && !document.hidden) keys.open = true;
    if (!result?.ok) {
      const code = result?.code;
      if (code === 'session') reset();
      if (code === 'stale' || op === 'refresh' || op === 'semantic') showResults([]);
      if (code !== 'cancelled') message = Object.hasOwn(labels, code) ? code : 'failed';
    } else if (op === 'openVault' || op === 'openNote') {
      message = ['requested','choose'].includes(result.opened) ? result.opened : 'reveal';
    } else if (keyAction) {
      message = op === 'removeToken' ? 'removed' : save ? 'saved' : 'temporary';
      closeKeys();
    } else if (op === 'select' || op === 'refresh') {
      if (op === 'select') reset();
      else showResults([]);
      index = result;
    } else if (op === 'search') {
      showResults(result.results, payload.query);
      if (!results.length) message = 'none';
    } else if (op === 'prepareSemantic') {
      // Do not approve a partial preview of a larger transfer.
      if (!Array.isArray(result.passages) || result.passages.length > 32) message = 'failed';
      else if (!result.passages.length) message = 'noSemantic';
      else showResults(result.passages, payload.query, 'preview', result.truncated || index.truncated);
    } else if (op === 'semantic') {
      showResults(result.results, payload.query, fallback ? 'textSources' : 'semanticSources', !fallback && limited);
      fallbackNotice = !!fallback;
      message = fallback || (results.length ? '' : 'noSemantic');
    } else if (op === 'ask') {
      checkedAt = new Date();
      showAnswer(result.answer);
    }
    render();
    if (keyError && keys.open) token.focus();
    else if ((op === 'prepareSemantic' || op === 'semantic') && index?.count) {
      (results.length ? list : input).focus();
    }
    if (result?.ok && keyAction) keyMenu.focus();
    if (result?.ok && op === 'select' && index?.count) input.focus();
    if (result?.ok && op === 'forget') select.focus();
  }

  form.onsubmit = event => {
    event.preventDefault();
    void run('search');
  };
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.parentElement === list && !pending) {
      const index = [...list.children].indexOf(event.target);
      const jump = citations.querySelector('[data-citation="'+(index+1)+'"]');
      if (jump) {
        event.preventDefault();
        event.stopPropagation();
        jump.focus();
        return;
      }
    }
    if (event.key === 'Escape' && mode === 'preview' && !pending) {
      event.preventDefault();
      event.stopPropagation();
      void run('cancelSemantic');
    }
  });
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
