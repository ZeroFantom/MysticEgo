// Fixed local vocabulary. Never infer an action from a substring, an LM reply,
// a history item or a provider-supplied link.
const phrases={
  help:['Что ты умеешь?','What can you do?','你会做什么？','무엇을 할 수 있어?'],
  connection:['Проверь подключение','Check connection','检查连接','연결 확인'],
  appearance:['Открой настройки','Open settings','打开设置','설정 열기'],
  journal:['Открой журнал','Open log','打开日志','로그 열기'],
  tools:['Покажи инструменты','Show tools','显示工具','도구 표시'],
  wave:['Помаши','Wave','挥手','손 흔들기'],
  nod:['Кивни','Nod','点头','끄덕이기'],
  sit:['Присядь','Sit down','坐下','앉기'],
  dance:['Потанцуй','Dance','跳舞','춤추기'],
  smile:['Улыбнись','Smile','微笑','웃기'],
  crawl:['Проползи','Crawl','爬行','기어가기'],
  stretch:['Потянись','Stretch','伸懒腰','기지개 켜기'],
  think:['Задумайся','Think','思考','생각하기'],
  celebrate:['Порадуйся','Celebrate','庆祝','기뻐하기'],
  shrug:['Пожми плечами','Shrug','耸肩','어깨 으쓱하기'],
  stop:['Стоп','Stop','停止','멈춰']
};
const labels={
  title:['Команды на этом ПК','Commands on this PC','本机命令','이 PC의 명령'],
  hint:['Выберите команду и отправьте её. Она останется на этом ПК.',
    'Choose a command and send it. It stays on this PC.','选择并发送命令。命令仅在本机执行。','명령을 선택하고 전송하세요. 이 PC에서만 실행됩니다.'],
  example:['Для запуска по псевдониму из «Инструментов» напишите «запусти приложение music».',
    'To open an app by its alias in Tools, type “launch app music”.',
    '按工具中的别名打开应用，请输入“启动应用 music”。','도구에 등록한 별칭으로 열려면 “앱 실행 music”을 입력하세요.'],
  launched:['Приложение запущено.','App launched.','应用已启动。','앱이 실행되었습니다.'],
  unknown:['Неизвестный псевдоним. Задайте его в разделе «Инструменты».',
    'Unknown alias. Set it in Tools.','未知别名。请在工具中设置。','알 수 없는 별칭입니다. 도구에서 설정하세요.'],
  denied:['Для запуска нужно разрешение «Управление компьютером».',
    'Computer control permission is required to launch an app.','启动应用需要控制电脑的权限。','앱 실행에는 컴퓨터 제어 권한이 필요합니다.'],
  cancelled:['Запуск отменён.','Launch cancelled.','已取消启动。','실행이 취소되었습니다.'],
  changed:['Настройки изменились. Проверьте псевдоним в разделе «Инструменты».',
    'Settings changed. Check the alias in Tools.','设置已更改。请在工具中检查别名。','설정이 변경되었습니다. 도구에서 별칭을 확인하세요.'],
  busy:['Дождитесь завершения предыдущего запуска.','Wait for the previous launch to finish.',
    '请等待上次启动完成。','이전 실행이 끝날 때까지 기다리세요.'],
  local:['Локально · Audit','Local · Audit','本机 · Audit','로컬 · Audit'],
  confirm:['Выполнить голосовую команду?','Run this voice command?','执行这条语音命令？','이 음성 명령을 실행할까요?'],
  run:['Выполнить','Run','执行','실행'],
  dismiss:['Скрыть результат','Dismiss result','关闭结果','결과 닫기'],
  help:['Могу открыть разделы Audit, проверить личный узел и попросить персонажа выполнить жест.',
    'I can open Audit screens, check your personal node and ask your avatar to move.',
    '我可以打开 Audit 页面、检查个人节点和控制虚拟形象动作。','Audit 화면 열기, 개인 노드 확인 및 아바타 동작을 지원합니다.'],
  online:['Личный узел Audit на этом ПК отвечает.','Your personal Audit node is responding on this PC.',
    '本机的个人 Audit 节点已响应。','이 PC의 개인 Audit 노드가 응답합니다.'],
  starting:['Личный узел Audit запущен, но пока не отвечает.','Your personal Audit node is running but not responding yet.',
    '个人 Audit 节点正在运行，但尚未响应。','개인 Audit 노드가 실행 중이지만 아직 응답하지 않습니다.'],
  offline:['Личный узел Audit не отвечает. Запустите его на экране обзора.',
    'Your personal Audit node is offline. Start it from Overview.',
    '个人 Audit 节点离线。请从概览页面启动。','개인 Audit 노드가 오프라인입니다. 개요에서 시작하세요.'],
  pointed:['Кнопка подсвечена','Button highlighted','按钮已高亮','버튼 강조됨'],
  interrupted:['Действие отменено. Проверьте окно и повторите команду.',
    'Action cancelled. Check the window and try again.','操作已取消。请检查窗口并重试。','작업이 취소되었습니다. 창을 확인하고 다시 시도하세요.'],
  opened:['Открыт раздел','Opened','已打开','화면 열림'],
  sent:['Команда передана персонажу','Sent to avatar','已发送至虚拟形象','아바타에 전달됨'],
  absent:['Персонаж недоступен. Откройте его на экране обзора.',
    'Avatar unavailable. Open it from Overview.','虚拟形象不可用。请从概览页面打开。','아바타를 사용할 수 없습니다. 개요에서 열어 주세요.'],
  stopped:['Озвучка и движения остановлены.','Speech and movement stopped.','语音和动作已停止。','음성과 동작이 중지되었습니다.'],
  quiet:['Озвучка остановлена. Персонаж недоступен.','Speech stopped. Avatar unavailable.',
    '语音已停止。虚拟形象不可用。','음성이 중지되었습니다. 아바타를 사용할 수 없습니다.'],
  failed:['Не удалось выполнить локальную команду.','Could not run the local command.',
    '无法执行本机命令。','로컬 명령을 실행할 수 없습니다.']
};
const gestures={
  wave:['wave','happy'],nod:['nod','neutral'],sit:['sit','neutral'],
  crawl:['crawl','neutral'],stretch:['stretch','happy'],think:['think','neutral'],
  celebrate:['celebrate','happy'],shrug:['shrug','surprised'],
  dance:['dance','happy'],smile:['idle','happy'],stop:['stop','neutral']
};
const screens=new Set(['appearance','journal','tools']);
const locale=lang=>({ru:0,en:1,'zh-CN':2,ko:3})[lang]??1;
export const gestureLabel=(name,lang)=>phrases[name][locale(lang)];
export const commandText=(key,lang)=>labels[key][locale(lang)];
const buttonNames={
  journal:['журнал','activity','日志','로그'],tools:['инструменты','tools','工具','도구'],
  appearance:['оформление','appearance','外观','외관'],overview:['обзор','overview','概览','개요']
};
function buttonPhrase(kind,screen,index){
  const name=buttonNames[screen][index];
  return (kind==='point'?['Покажи кнопку '+name,'Show the '+name+' button','显示'+name+'按钮',name+' 버튼 표시']:
    ['Нажми кнопку '+name,'Press the '+name+' button','按下'+name+'按钮',name+' 버튼 누르기'])[index];
}
export const commandExamples=lang=>[
  ...Object.values(phrases).map(row=>row[locale(lang)]),
  buttonPhrase('point','journal',locale(lang)),buttonPhrase('press','tools',locale(lang))
];

function normalize(raw){
  if(typeof raw!=='string'||raw.length>80||/[\r\n\p{Cf}]/u.test(raw))return '';
  return raw.trim().toLowerCase().replace(/[ \t]+/g,' ').replace(/[?!.。！？]$/u,'');
}
const commands=new Map(Object.entries(phrases).flatMap(([key,row])=>row.map(phrase=>[normalize(phrase),key])));
for(const screen of Object.keys(buttonNames)){
  for(const kind of ['point','press'])for(let i=0;i<4;i++){
    commands.set(normalize(buttonPhrase(kind,screen,i)),Object.freeze({kind,screen}));
  }
}
const aliasPattern=/^[a-z0-9_.-]{1,40}$/;
export function localCommand(raw){
  const normalized=normalize(raw);
  if(!normalized)return;
  // Dots are meaningful in aliases. Match the original input, not a string
  // with sentence punctuation removed.
  const alias=/^(?:запусти(?: приложение)?|launch app|启动应用|앱 실행) ([a-z0-9_.-]{1,40})$/i.exec(raw.trim())?.[1];
  if(alias&&aliasPattern.test(alias))return {kind:'launch',alias};
  return commands.get(normalized);
}

// The caller supplies owner-bound callbacks, not renderer-selected IPC names.
export async function executeCommand(command,{generation,current,navigate,snapshot,gesture,stopSpeech,typed=false,launch,guide}){
  if(!Number.isSafeInteger(generation)||!current())return null;
  const react=success=>{
    if(current())void Promise.resolve().then(()=>{
      if(current())return gesture(generation,...gestures[success?'celebrate':'shrug']);
    }).catch(()=>{});
  };
  try{
    if(command?.kind==='point'||command?.kind==='press'){
      if(!Object.hasOwn(buttonNames,command.screen))return null;
      const result=await guide(command,generation,current);
      return current()?result:null;
    }
    if(command?.kind==='launch'){
      if(!typed||typeof command.alias!=='string'||!aliasPattern.test(command.alias))return null;
      const response=await launch(generation,command.alias);
      if(!current())return null;
      react(response?.ok===true);
      if(response?.ok===true)return {message:'launched'};
      const reason=response?.reason;
      return {message:['unknown','denied','changed','cancelled','busy'].includes(reason)?reason:'failed'};
    }
    if(typeof command!=='string'||!Object.hasOwn(phrases,command))return null;
    if(command==='help')return {message:'help'};
    if(screens.has(command)){
      const detail=navigate(command);
      return detail?{message:'opened',detail}:{message:'failed'};
    }
    if(command==='connection'){
      const state=await snapshot();
      if(!current()||state?.accountGeneration!==generation||!state.actor||state.isAgent!==false)return null;
      react(state.personalOnline===true);
      return {message:state.personalOnline?'online':state.personalRunning?'starting':'offline'};
    }
    if(command==='stop')stopSpeech();
    const response=await gesture(generation,...gestures[command]);
    if(!current())return null;
    if(command==='stop')return {message:response?.ok===true?'stopped':'quiet'};
    return response?.ok===true?{message:'sent',command}:{message:'absent'};
  }catch{
    if(!current())return null;
    if(command==='stop')return {message:'quiet'};
    if(command?.kind==='launch'||command==='connection')react(false);
    return {message:Object.hasOwn(gestures,command)?'absent':'failed'};
  }
}
export function commandResult(result,lang){
  const detail=result.command?phrases[result.command][locale(lang)]:result.detail;
  return commandText(result.message,lang)+(detail?' · '+detail:'');
}
