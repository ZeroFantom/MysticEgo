import {usePresentation} from '../app/presentation';

const labels={
  title:['Аватар на телефоне','Avatar on your phone','手机上的虚拟形象','휴대폰 아바타'],
  chibi:['Чиби в приложении','In-app chibi','应用内迷你助手','앱 속 미니 캐릭터'],
  help:['Выберите спутника. Перетаскивайте его за фигурку, коснитесь для меню. При вводе текста он скроется.',
        'Choose a companion. Drag to move and tap for the menu. It hides when you type.',
        '选择助手，拖动可移动，点按打开菜单。输入时自动隐藏。','캐릭터를 고르세요. 끌어서 옮기고 탭하여 메뉴를 엽니다. 입력 중에는 숨겨집니다.'],
  overlay:['Поверх других приложений','Show over other apps','在其他应用上层显示','다른 앱 위에 표시'],
  overlayOff:['Выключить поверх приложений','Stop showing over other apps','停止在其他应用上层显示','다른 앱 위 표시 끄기'],
  overlayHelp:['Нужно отдельное разрешение Android. После выдачи разрешения нажмите ещё раз.',
    'Requires separate Android permission. Tap again after granting access.',
    '需要单独的 Android 权限。授权后请再次点按。','별도의 Android 권한이 필요합니다. 허용 후 다시 누르세요.'],
  overlayActive:['Сверните MysticEgo, чтобы увидеть чиби. Нажмите × на фигурке, чтобы выключить показ поверх приложений.',
    'Minimize MysticEgo to see your chibi. Tap × on it to stop showing over other apps.',
    '将 MysticEgo 切到后台即可看到助手，点按 × 关闭悬浮显示。','MysticEgo를 최소화하면 캐릭터가 보입니다. ×를 눌러 다른 앱 위 표시를 끄세요.'],
  remove:['Убрать чиби','Hide chibi','隐藏助手','미니 캐릭터 숨기기'],
  mica:['Мика','Mica','米卡','미카'],
  traveller:['Странник','Traveller','旅人','여행자'],
  ember:['Эмбер','Ember','安珀','엠버'],
  chat:['В чат','Open chat','打开聊天','채팅 열기'],
  camera:['Камера и аватар','Camera and avatar','相机和虚拟形象','카메라와 아바타'],
  privacy:['VRM появится поверх видео. Камера работает только на этом экране. Кадры не записываются и не отправляются.',
    'Your VRM is placed over live video on this screen only. Frames are never recorded or uploaded.',
    '此屏幕将显示实时视频上的 VRM。画面不会被录制或上传。','이 화면에서만 카메라 영상 위에 VRM을 표시합니다. 영상은 저장하거나 전송하지 않습니다.'],
  preview:['Примерить без камеры','Preview without camera','无相机预览','카메라 없이 보기'],
  start:['Открыть камеру','Open camera','打开相机','카메라 열기'],
  close:['Вернуться','Back','返回','돌아가기'],
  stop:['Закрыть камеру','Close camera','关闭相机','카메라 닫기'],
  busy:['Ожидаем разрешение…','Waiting for permission…','等待授权…','권한 대기 중…'],
  blocked:['Не удалось открыть камеру. Проверьте разрешение или выберите просмотр без камеры.',
    'Camera unavailable. Check permissions or try a camera-free preview.','相机不可用。请检查权限或使用无相机预览。','카메라를 열 수 없습니다. 권한을 확인하거나 카메라 없이 미리 보세요.'],
  size:['Размер','Size','大小','크기'],
  sceneChat:['Чат в AR','AR chat','AR 聊天','AR 채팅'],
  interact:['Коснитесь персонажа для приветствия. Коснитесь фона, чтобы его переместить.',
   'Tap the avatar to say hello. Tap the background to move it.','点按角色打招呼。点按背景移动角色。','아바타를 눌러 인사하고 배경을 눌러 이동하세요.'],
  place:['Коснитесь экрана, чтобы передвинуть персонажа.','Tap the scene to move the avatar.','点按场景可移动角色。','화면을 탭해 아바타를 옮기세요.'],
  reset:['В центр','Center','居中','가운데'],
  demo:['Стартовая модель Scout','Scout starter model','Scout 初始模型','Scout 기본 모델'],
  failed:['Модель недоступна.','Model unavailable.','模型不可用。','모델을 불러올 수 없습니다.'],
  spatial:['Пространственный AR в Chrome','Spatial AR in Chrome','在 Chrome 中打开空间 AR','Chrome에서 공간 AR'],
  chrome:['Нужны ARCore и отдельный вход в браузере.','Requires ARCore and a separate browser sign-in.','需要 ARCore 和单独的浏览器登录。','ARCore 및 별도 브라우저 로그인이 필요합니다.'],
  idle:['Стоять','Idle','站立','서기'],
  wave:['Привет','Wave','挥手','손 흔들기'],
  nod:['Кивок','Nod','点头','끄덕이기'],
  dance:['Танец','Dance','跳舞','춤추기'],
  sit:['Сесть','Sit','坐下','앉기'],
  walk:['Шаги','Walk','走路','걷기']
} as const;
export function useMobileLabels(){
 const {value:{language}}=usePresentation();
 const index={ru:0,en:1,'zh-CN':2,ko:3}[language];
 return (key:keyof typeof labels)=>labels[key][index];
}
