import {publicSiteCatalog} from './publicSiteCatalog.ts';

// Source phrases are stable migration keys; unknown phrases stay visible until translated.
export const catalog:Record<string,readonly [string,string,string,string?]>={
  ...publicSiteCatalog,
  "Приватность профиля": ["Profile privacy", "个人资料隐私", "프로필 공개 설정"],
  "Чаты": ["Chats", "聊天", "채팅"],
  "Никнейм, ID или ссылка": ["Nickname, ID or link", "昵称、ID 或链接", "닉네임, ID 또는 링크"],
  "Мой ID": ["My ID", "我的 ID", "내 ID"],
  "Поделиться": ["Share", "分享", "공유"],
  "Очистить поиск": ["Clear search", "清除搜索", "검색 지우기"],
  "Начните переписку": ["Start a conversation", "开始聊天", "대화 시작"],
  "Найдите собеседника и отправьте запрос в контакты.": ["Search for someone and send a contact request.", "搜索用户并发送好友请求。", "상대방을 검색해 친구 요청을 보내세요."],
  "К списку чатов": ["Back to chats", "返回聊天列表", "채팅 목록으로"],
  "Напишите первое сообщение": ["Send the first message", "发送第一条消息", "첫 메시지를 보내세요"],
  "Сообщение": ["Message", "消息", "메시지"],
  "Написать сообщение": ["Write a message", "输入消息", "메시지 입력"],
  "Сохранить изменения": ["Save changes", "保存更改", "변경 사항 저장"],
  "Отправить": ["Send", "发送", "보내기"],
  "Вы": ["You", "你", "나"],
  "Показать 3D-аватар": ["Show 3D avatar", "显示 3D 虚拟形象", "3D 아바타 표시"],
  "Очистить историю": ["Clear history", "清空历史记录", "기록 삭제"],
  "История диалога": ["Chat history", "对话记录", "채팅 기록"],
  "Озвучить ответ": ["Read reply aloud", "朗读回复", "답변 읽기"],
  "Сообщение ассистенту": ["Message the assistant", "给助手发消息", "어시스턴트에게 메시지 보내기"],
  "Отправить ассистенту": ["Send to assistant", "发送给助手", "어시스턴트에게 보내기"],
  "Напишите сообщение, чтобы начать разговор.": ["Send a message to start a conversation.", "发送消息开始对话。", "메시지를 보내 대화를 시작하세요."],
  "Очистить историю этого диалога?": ["Clear this chat history?", "清空这段对话的记录？", "이 대화의 기록을 삭제할까요?"],
  "Очистить": ["Clear", "清空", "지우기"],
  "Ассистент отвечает": ["Assistant is replying", "助手正在回复", "어시스턴트가 답변 중입니다"],
  "Стоп": ["Stop", "停止", "정지"],
  "Музыка": ["Music", "音乐", "음악"],
  "Убрать компаньона": ["Hide companion","隐藏伙伴","동반자 숨기기"],
  "Компаньон на странице": ["Page companion","页面伙伴","페이지 동반자"],
  "Выберите модель VRM до 24 МиБ.": ["Select a VRM up to 24 MiB.","请选择不超过 24 MiB 的 VRM 模型。","24MiB 이하의 VRM 모델을 선택하세요."],
  "Прогулка": ["Walk","散步","산책"],
  "Сесть на край": ["Sit on an edge","坐在边缘","가장자리에 앉기"],
  "Стоять": ["Stand","站立","서기"],
  "Выбрать музыку": ["Choose music","选择音乐","음악 선택"],
  "Пауза": ["Pause","暂停","일시 정지"],
  "Воспроизвести": ["Play","播放","재생"],
  "Не удалось включить музыку.": ["Could not play music.","无法播放音乐。","음악을 재생할 수 없습니다."],
  "Открыть локальную VRM": ["Open a local VRM file","打开本地 VRM 文件","로컬 VRM 파일 열기"],
  "Мастерская VRM": ["VRM workshop","VRM 工作坊","VRM 작업실"],
  "Переместить панель": ["Move toolbar","移动工具栏","도구 모음 이동"],
  "Движение ограничено в системе": ["Reduced motion is on","已启用减弱动态效果","동작 줄이기 사용 중"],
  "Танец под музыку": ["Dancing to the music","随音乐起舞","음악에 맞춰 춤추는 중"],
  "VRM и музыка остаются на устройстве": ["VRM and music stay on this device","VRM 和音乐仅保留在本设备上","VRM과 음악은 이 기기에만 저장됩니다"],
  "Локальная диагностика только для владельца. Состояние обработчика доступно в метриках.": ["Local owner-only diagnostics. Worker status is available in metrics.","仅供所有者使用的本地诊断。处理器状态见指标。","소유자 전용 로컬 진단입니다. 처리기 상태는 지표에서 확인할 수 있습니다."],
  "Итерации наблюдаются": ["Iterations observed","已观测到迭代","반복 실행 관측됨"],
  "Синхронизация губ по записи": ["Lip sync from a recording","使用录音同步口型","녹음으로 입 모양 맞추기"],
  "Запись для синхронизации губ": ["Lip sync recording","口型同步录音","입 모양 동기화용 녹음"],
  "Аудиозапись": ["Audio recording","录音","녹음 파일"],
  "Метки Rhubarb JSON": ["Rhubarb JSON cues","Rhubarb JSON 时间标记","Rhubarb JSON 시간 정보"],
  "Выберите звук и метки Rhubarb для той же записи. Оба файла остаются на устройстве.": ["Choose audio and the matching Rhubarb cues. Both files stay on this device.","选择录音及对应的 Rhubarb 时间标记。两个文件都保留在本机上。","녹음과 해당 Rhubarb 시간 정보를 선택하세요. 두 파일은 이 기기에만 저장됩니다."],
  "Проверьте файл Rhubarb JSON и порядок меток времени.": ["Check the Rhubarb JSON file and the order of its timestamps.","请检查 Rhubarb JSON 文件及其时间标记顺序。","Rhubarb JSON 파일과 시간 순서를 확인하세요."],
  "Выберите аудиозапись до 24 МиБ в поддерживаемом браузером формате.": ["Choose an audio file up to 24 MiB in a format supported by your browser.","请选择不超过 24 MiB 且浏览器支持的音频文件。","브라우저가 지원하는 형식의 24 MiB 이하 오디오 파일을 선택하세요."],
  "Сбой итерации": ["Iteration failed","迭代失败","반복 실행 실패"],
  "Heartbeat устарел": ["Heartbeat stale","心跳过期","하트비트 지연"],
  "Нет наблюдений": ["No observations","暂无观测","관측 없음"],
  "Состояние Worker": ["Worker status","处理器状态","워커 상태"],
  "Свежие heartbeat": ["Fresh heartbeats","近期心跳","최근 하트비트"],
  "Устаревшие heartbeat": ["Stale heartbeats","过期心跳","오래된 하트비트"],
  "Карантин сейчас": ["Current quarantine","当前隔离队列","현재 격리"],
  "История за 24 часа · UTC": ["24-hour history · UTC","24 小时历史 · UTC","24시간 기록 · UTC"],
  "Завершено": ["Completed","已完成","완료"],
  "Повторные попытки": ["Retries","重试","재시도"],
  "В карантин": ["Quarantined","已隔离","격리됨"],
  "Почасовые результаты обработки": ["Hourly processing outcomes","每小时处理结果","시간별 처리 결과"],
  "Технические ошибки": ["Technical errors","技术错误","기술 오류"],
  "Длительность обработки": ["Processing duration","处理耗时","처리 시간"],
  "Счётчики попыток, не людей. Текущий час неполный. Heartbeat не подтверждает доступность провайдера или заданное число реплик.": ["Attempt counts, not people. Current hour is partial. Heartbeat does not establish provider availability or expected replica count.","统计的是尝试次数而非人数。当前小时尚未结束。心跳不能证明服务商可用性或预期副本数量。","사람 수가 아닌 시도 횟수입니다. 현재 시간은 집계 중입니다. 하트비트는 제공업체 가용성이나 예상 복제본 수를 증명하지 않습니다."],
  "Очередь событий KYC": ["KYC event backlog","KYC 事件积压","KYC 이벤트 대기열"],
  "Задержанные события KYC": ["Delayed KYC events","延迟的 KYC 事件","지연된 KYC 이벤트"],
  "Ожидающие сверки KYC": ["Unreconciled KYC evidence","待核对的 KYC 证据","대조 대기 중인 KYC 증거"],
  "Провайдер KYC": ["KYC provider","KYC 服务商","KYC 제공업체"],
  "Обработчик Webhooks": ["Webhook worker","Webhook 处理器","Webhook 처리기"],
  "Не настроено": ["Not configured","未配置","설정되지 않음"],
  "Локальная диагностика только для владельца. Реальные провайдеры и обработчик не подключены.": ["Local owner-only diagnostics. Real providers and worker are not connected.","仅供所有者使用的本地诊断。尚未连接真实服务商和处理器。","소유자 전용 로컬 진단입니다. 실제 제공업체와 처리기는 연결되지 않았습니다."],
  "Запросите технический снимок.": ["Request a technical snapshot.","请求技术快照。","기술 스냅샷을 요청하세요."],
  "Технический снимок получен.": ["Technical snapshot received.","已获取技术快照。","기술 스냅샷을 받았습니다."],
  "Диапазоны очереди приблизительные. Это не данные о личности и не проверка доступности провайдера.": ["Backlog ranges are approximate. They are not identity data or a provider availability check.","积压范围为近似值，不是身份数据或服务商可用性检查。","대기열 범위는 근사치입니다. 신원 데이터나 제공업체 가용성 검사가 아닙니다."],
  "Проверка не начата": ["Verification not started","尚未开始验证","인증을 시작하지 않음"],
  "Ожидает проверки": ["Verification pending","等待验证","인증 대기 중"],
  "Требуется рассмотрение": ["Review required","需要审核","검토 필요"],
  "Подтверждение записано": ["Verification recorded","已记录验证结果","인증 결과 기록됨"],
  "Проверка отклонена": ["Verification rejected","验证未通过","인증 거부됨"],
  "Срок проверки истёк": ["Verification expired","验证已过期","인증 만료됨"],
  "Подтверждение отозвано": ["Verification revoked","验证已撤销","인증 철회됨"],
  "Identity Center · Личность": ["Identity Center","身份中心","신원 센터"],
  "Локальный тестовый режим. Статус не подтверждает текущий допуск к игре или финансовым операциям.": ["Local test mode. This status does not establish current eligibility for games or financial operations.","本地测试模式。此状态不代表当前具备游戏或金融操作资格。","로컬 테스트 모드입니다. 이 상태는 현재 게임 또는 금융 거래 자격을 증명하지 않습니다."],
  "Начать проверку личности пока нельзя.": ["Identity verification cannot be started yet.","目前尚无法开始身份验证。","아직 신원 인증을 시작할 수 없습니다."],
  "Статус недоступен": ["Status unavailable","状态不可用","상태를 확인할 수 없음"],
  "Игра": ["Game", "游戏", "게임"],
  "Финансы": ["Funding", "项目资金", "개발 자금"],
  "Инвесторам": ["Investors", "投资者", "투자자"],
  "Разделы сайта": ["Site menu", "网站菜单", "사이트 메뉴"],
  "Стикеры": ["Stickers","贴纸","스티커"],
  "Наборы стикеров": ["Sticker packs","贴纸包","스티커 팩"],
  "Коты эфира": ["Ether Cats","以太猫","에테르 고양이"],
  "Мои стикеры": ["My stickers","我的贴纸","내 스티커"],
  "Привет!": ["Hello!","你好！","안녕!"],
  "Спасибо!": ["Thank you!","谢谢！","고마워!"],
  "Ура!": ["Hooray!","太棒了！","만세!"],
  "Спокойной ночи": ["Good night","晚安","잘 자"],
  "Вот это да!": ["Wow!","哇！","와!"],
  "Внимание": ["Attention","注意","주목"],
  "Чиби эфира": ["Ether Chibis","以太Q版角色","에테르 치비"],
  "Ритм эфира": ["Ether Beats","以太节拍","에테르 리듬"],
  "Танцуем!": ["Let’s dance!","一起跳舞吧！","같이 춤춰요!"],
  "Я слушаю": ["I'm listening","我在听","듣고 있어요"],
  "Посижу рядом": ["I'll sit with you","坐在你身旁","옆에 앉을게요"],
  "Прыгаю от радости!": ["Jumping for joy!","开心得跳起来！","기뻐서 펄쩍!"],
  "Уморил!": ["Too funny!","笑死我了！","너무 웃겨!"],
  "Сердечко": ["A little heart","送你一颗心","작은 하트"],
  "Фыр-фыр!": ["Hmph!","哼哼！","흥!"],
  "Что такое?": ["What is it?","怎么了？","무슨 일이야?"],
  "Прости": ["Sorry","对不起","미안해"],
  "Какао": ["Hot cocoa","热可可","따뜻한 코코아"],
  "Доброе утро!": ["Good morning!","早上好！","좋은 아침!"],
  "Мне грустно": ["I’m sad","我好难过","슬퍼"],
  "Аплодирую": ["Applause","鼓掌","박수"],
  "Согласен!": ["Agreed!","同意！","동의해!"],
  "Уютно": ["Cozy","好舒服","포근해"],
  "Думаю": ["Thinking","让我想想","생각 중"],
  "Приветик!": ["Hi there!","嗨！","안녕~!"],
  "Цветы для тебя": ["Flowers for you","送你的花","너를 위한 꽃"],
  "Пожалуйста!": ["Pretty please!","拜托啦！","제발!"],
  "Смущаюсь": ["I’m blushing","我害羞了","쑥스러워"],
  "Сны на луне": ["Moon dreams","月亮上的梦","달에서 꾸는 꿈"],
  "Лови звезду!": ["Catch a star!","接住星星！","별을 받아!"],
  "Ого!": ["Whoa!","哇哦！","우와!"],
  "Я справлюсь!": ["I’ve got this!","我能行！","해낼 수 있어!"],
  "Победа!": ["Victory!","胜利！","승리!"],
  "Подозрительно…": ["Suspicious…","有点可疑……","수상한데…"],
  "Я надулся": ["I’m sulking","我闹别扭了","나 삐졌어"],
  "Обнимашки!": ["Hugs!","抱抱！","안아 줄게!"],
  "Воздушный поцелуй": ["Blowing a kiss","飞吻","손키스"],
  "Читаю": ["Reading","正在读书","책 읽는 중"],
  "Ах!": ["Gasp!","啊！","앗!"],
  "Чайная пауза": ["Tea break","喝茶休息一下","차 한잔"],
  "Ха-ха!": ["Ha-ha!","哈哈！","하하!"],
  "Отлично!": ["Well done!","太棒了！","잘했어!"],
  "Портреты «Граней эфира»": ["Ether Facets portraits","「以太棱面」肖像","에테르의 면 초상화"],
  "Сбросить портрет": ["Clear portrait","清除肖像","초상화 지우기"],
  "Ссылка на свой аватар": ["Custom avatar URL","自定义头像链接","사용자 아바타 URL"],
  "Галерея «Грани эфира»": ["Ether Facets gallery","「以太棱面」画廊","에테르의 면 갤러리"],
  "Грани эфира": ["Ether Facets","以太棱面","에테르의 면"],
  "Портреты для профиля, эскизы костюмов и знаки мира Ether and Chaos.": ["Profile portraits, costume concepts and emblems from Ether and Chaos.","《以太与混沌》的个人资料肖像、服装概念与徽记。","Ether and Chaos의 프로필 초상화, 의상 콘셉트, 문양입니다."],
  "Портреты": ["Portraits","肖像","초상화"],
  "Картограф": ["Cartographer","制图师","지도 제작자"],
  "Архивариус": ["Archivist","档案员","기록관"],
  "Странница": ["Wanderer","旅人","방랑자"],
  "Хранитель": ["Keeper","守护者","수호자"],
  "Эскизы костюмов": ["Costume concepts","服装概念","의상 콘셉트"],
  "Плащ Берега": ["Shore Cloak","海岸斗篷","해안의 망토"],
  "Одеяние Сумерек": ["Twilight Robe","暮色长袍","황혼의 로브"],
  "Мантия Рассвета": ["Dawn Mantle","黎明披肩","새벽의 망토"],
  "Знаки мира": ["World emblems","世界徽记","세계 문양"],
  "Эфир": ["Ether","以太","에테르"],
  "Луна": ["Moon","月亮","달"],
  "Орбита": ["Orbit","轨道","궤도"],
  "Ткань": ["Fabric","织物","직물"],
  "Клиент сообщил об отрисовке кадра": ["Client reported a rendered frame","客户端报告已渲染一帧","클라이언트가 프레임 렌더링을 보고했습니다."],
  "Запрос отправлен в очередь телефона": ["Request queued for phone","请求已进入手机队列","휴대전화 요청 대기열 등록"],
  "Ожидает подтверждения на телефоне": ["Waiting for phone confirmation","等待手机确认","휴대전화 확인 대기"],
  "Запрос недоступен": ["Request unavailable","请求不可用","요청 사용 불가"],
  "Результат пока неизвестен": ["Result unknown","结果暂时未知","결과를 아직 알 수 없음"],
  "Откройте MCP на телефоне и включите приём. Запрос действует две минуты.": ["Open MCP on the phone and enable reception. The request expires in two minutes.","在手机上打开 MCP 并启用接收。请求两分钟后过期。","휴대전화에서 MCP를 열고 수신을 활성화하세요. 요청은 2분 후 만료됩니다."],
  "Закрыть просмотр": ["Close view","关闭视图","보기 닫기"],
  "Доставка запроса": ["Request delivery","请求传递","요청 전달"],
  "Ручной обмен подписью": ["Manual signature transfer","手动传递签名","수동 서명 전달"],
  "Проверка присутствия телефона": ["Phone presence test","手机在场验证测试","휴대전화 보유 확인 테스트"],
  "Одноразовый запрос присутствия": ["One-time presence challenge","一次性在场验证挑战","일회용 보유 확인 챌린지"],
  "Подпись присутствия проверена. Права не выданы.": ["Presence signature verified. No authority granted.","在场签名已验证。未授予权限。","보유 확인 서명을 검증했습니다. 권한은 부여되지 않았습니다."],
  "Доступен закрытый пилот регистрации кандидатного ключа. Вход и восстановление отключены.": ["Private candidate enrollment pilot available. Sign-in and recovery disabled.","可使用封闭候选密钥注册试点。登录和恢复已禁用。","비공개 후보 키 등록 파일럿을 사용할 수 있습니다. 로그인 및 복구는 비활성화되었습니다."],
  "Пилот DarkIdentity": ["DarkIdentity pilot","DarkIdentity 试点","DarkIdentity 파일럿"],
  "Только кандидатные ключи. Не используйте их для восстановления доступа.": ["Candidate keys only. Do not use them for account recovery.","仅限候选密钥。请勿用于账户恢复。","후보 키 전용입니다. 계정 복구에 사용하지 마세요."],
  "В Android откройте KEY → Candidate enrollment. Укажите аккаунт и сервер, создайте ключ и перенесите его публичную часть сюда.": ["On Android open KEY → Candidate enrollment. Enter the account and realm, create a key and paste its public part here.","在 Android 打开 KEY → Candidate enrollment。输入账户和域，创建密钥并在此粘贴公钥。","Android에서 KEY → Candidate enrollment를 열고 계정과 영역을 입력한 후 키를 생성하고 공개 키를 붙여넣으세요."],
  "Кандидатный ключ отозван.": ["Candidate key revoked.","候选密钥已撤销。","후보 키가 폐기되었습니다."],
  "Кандидатный ключ зарегистрирован.": ["Candidate key registered.","候选密钥已注册。","후보 키가 등록되었습니다."],
  "Запрос истёк. Начните заново.": ["Challenge expired. Start again.","请求已过期，请重新开始。","요청이 만료되었습니다. 다시 시작하세요."],
  "Подтвердите отзыв кандидатного ключа": ["Confirm candidate key revocation","确认撤销候选密钥","후보 키 폐기 확인"],
  "Публичный ключ": ["Public key","公钥","공개 키"],
  "Одноразовый запрос": ["One-time challenge","一次性挑战","일회용 챌린지"],
  "Подпись с телефона": ["Signature from phone","手机签名","휴대전화 서명"],
  "Отозвать ключ": ["Revoke key","撤销密钥","키 폐기"],
  "Подтвердить подпись": ["Confirm signature","确认签名","서명 확인"],
  "Создать запрос": ["Create challenge","创建挑战","챌린지 생성"],
  "Целевая система доверенных ключей. Регистрация и вход по ключам пока закрыты.": ["Target trusted-key system. Enrollment and key sign-in are not enabled.","目标可信密钥系统。尚未启用注册和密钥登录。","목표 신뢰 키 시스템입니다. 등록 및 키 로그인이 아직 비활성화되어 있습니다."],
  "Главное доверенное устройство": ["Primary trusted device","主要可信设备","기본 신뢰 기기"],
  "Физический ключ восстановления": ["Physical recovery key","物理恢复密钥","물리 복구 키"],
  "Делегированный ключ входа": ["Delegated sign-in key","委托登录密钥","위임 로그인 키"],
  "Требует аппаратной проверки": ["Hardware verification required","需要硬件验证","하드웨어 검증 필요"],
  "Кандидатные ключи не дают прав авторизации.": ["Candidate keys do not grant authorization.","候选密钥不授予授权。","후보 키는 권한을 부여하지 않습니다."],
  "Кандидат": ["Candidate","候选","후보"],
  "Отозван": ["Revoked","已撤销","폐기됨"],
  "Нет зарегистрированных кандидатных ключей.": ["No registered candidate keys.","没有已注册的候选密钥。","등록된 후보 키가 없습니다."],
  "При потере телефона и DarkCard — только ручное подтверждение личности через почту разработчиков. Автоматического восстановления по почте нет.": ["If both phone and DarkCard are lost, recovery requires manual identity verification via developer email. There is no automatic email recovery.","手机和 DarkCard 均丢失时，只能通过开发者邮件人工验证身份。不支持邮件自动恢复。","휴대전화와 DarkCard를 모두 분실하면 개발자 이메일을 통한 수동 신원 확인만 가능합니다. 자동 이메일 복구는 없습니다."],
  "Здесь отображается состояние текущего узла. Неизвестный статус не означает успешную проверку.": ["This page shows the current node status. Unknown does not mean a successful check.","此页显示当前节点状态。未知状态不代表检查成功。","현재 노드 상태를 표시합니다. 알 수 없는 상태는 검사 성공을 의미하지 않습니다."],
  "Контакты и сообщения относятся к вашей личности; приглашения не дают административных прав.": ["Contacts and messages belong to your identity; invitations do not grant administrator rights.","联系人和消息属于您的身份；邀请不授予管理权限。","연락처와 메시지는 개인 ID에 속하며 초대는 관리자 권한을 부여하지 않습니다."],
  "Здесь меняются язык, оформление и разрешения. Обучение не изменяет настройки.": ["Change language, appearance and permissions here. Tutorials do not change settings.","在此更改语言、外观和权限。教程不会修改设置。","언어, 외관 및 권한을 변경합니다. 튜토리얼은 설정을 변경하지 않습니다."],
  "Здесь находятся справка, примеры и каталог доступных методов.": ["Find help, examples and available methods here.","在此查找帮助、示例和可用方法。","도움말, 예제 및 사용 가능한 메서드를 확인합니다."],
  "Выберите исполнитель и команду, проверьте аргументы и разрешения. Обучение не отправляет команды.": ["Select a target and command, review arguments and permissions. Tutorials do not send commands.","选择目标和命令，检查参数及权限。教程不会发送命令。","대상과 명령을 선택하고 인수 및 권한을 검토하세요. 튜토리얼은 명령을 전송하지 않습니다."],
  "Сценарий описывает клики, координаты и время. Запуск требует отдельного подтверждения.": ["A scenario defines clicks, coordinates and timing. Running it requires separate confirmation.","场景定义点击、坐标和时间。执行需要单独确认。","시나리오는 클릭, 좌표 및 시간을 정의합니다. 실행에는 별도 확인이 필요합니다."],
  "Изучите описание команд и ограничения перед выполнением.": ["Review command descriptions and restrictions before executing.","执行前请查看命令说明和限制。","실행 전 명령 설명과 제한을 확인하세요."],
  "Состояние служб, обновления, последние измерения и журнал обслуживания. Ничего не перезапускается.": ["Service status, updates, latest measurements and maintenance history. No service is restarted.","服务状态、更新、最新测量和维护记录。不会重启服务。","서비스 상태, 업데이트, 최신 측정 및 유지보수 기록을 확인합니다. 서비스는 재시작되지 않습니다."],
  "Локальные и облачные модели, распознавание речи и доступные настройки.": ["Local and cloud models, speech recognition and available settings.","本地和云端模型、语音识别及可用设置。","로컬 및 클라우드 모델, 음성 인식과 사용 가능한 설정을 확인합니다."],
  "Проверяйте источник данных и готовность базы. Обучение не меняет подключение.": ["Check the data source and database readiness. Tutorials do not change connections.","检查数据来源和数据库就绪状态。教程不会修改连接。","데이터 원본과 데이터베이스 준비 상태를 확인하세요. 튜토리얼은 연결을 변경하지 않습니다."],
  "Метрики и наблюдаемость. Отсутствующие данные не равны нулю.": ["Metrics and observability. Missing data is not zero.","指标和可观测性。缺失数据不等于零。","메트릭과 관측성을 확인합니다. 누락된 데이터는 0이 아닙니다."],
  "Переключайте уровни детализации и изучайте связи компонентов.": ["Switch detail levels and explore component relationships.","切换详细程度并查看组件关系。","상세 수준을 전환하고 구성 요소 관계를 살펴보세요."],
  "Различайте успешно проверенное, ошибку, пропуск и отсутствие данных.": ["Distinguish successful checks, failures, skipped tests and missing data.","区分检查成功、失败、跳过和缺失数据。","검사 성공, 실패, 건너뜀 및 데이터 누락을 구분하세요."],
  "Сравнение загружается для выбранной ветки; цель ветки не выводится из имени.": ["Comparison loads for the selected branch; its purpose is not inferred from its name.","仅加载所选分支的比较；不根据名称推断分支用途。","선택한 브랜치의 비교를 불러옵니다. 이름으로 목적을 추정하지 않습니다."],
  "Локальные записи отличаются от GitHub. Публикация требует отдельного подтверждения.": ["Local records differ from GitHub records. Publishing requires separate confirmation.","本地记录与 GitHub 记录不同。发布需要单独确认。","로컬 기록과 GitHub 기록은 다릅니다. 게시에는 별도 확인이 필요합니다."],
  "Проверяйте статус локальной модели и доступные инструменты.": ["Check local model status and available tools.","检查本地模型状态和可用工具。","로컬 모델 상태와 사용 가능한 도구를 확인하세요."],
  "Настройте внешний вид и движения своего ассистента. Обучение не изменяет аватар.": ["Customize your assistant's appearance and motion. Tutorials do not change the avatar.","自定义助手的外观和动作。教程不会修改头像。","어시스턴트 외관과 동작을 설정합니다. 튜토리얼은 아바타를 변경하지 않습니다."],
  "Личные связи и общение не дают доступа к чужим устройствам.": ["Personal connections and communication do not grant access to other people's devices.","个人联系和交流不会授予他人设备的访问权限。","개인 연락과 대화는 다른 사람의 기기에 대한 접근 권한을 부여하지 않습니다."],
  "Разрешить ассистенту и MCP управлять навигацией этого видимого окна на 10 минут? Нажмите Escape, чтобы остановить.": ["Allow the assistant and MCP to navigate this visible window for 10 minutes? Press Escape to stop.","允许助手和 MCP 在 10 分钟内控制此可见窗口的导航？按 Escape 停止。","어시스턴트와 MCP가 이 표시된 창을 10분간 탐색하도록 허용할까요? Escape로 중지합니다."],
  "Интерактивное обучение": ["Interactive tutorials","交互式教程","대화형 튜토리얼"],
  "Начать обучение": ["Start tutorial","开始教程","튜토리얼 시작"],
  "Выберите урок: ассистент откроет доступные вкладки, подсветит раздел и объяснит его назначение. Только после разрешения, без запуска операций.": ["Choose a lesson: the assistant opens available pages, highlights the section and explains it. Only with consent, without executing operations.","选择课程：助手会打开可用页面、高亮区域并说明用途。仅在授权后进行，不执行操作。","수업을 선택하면 어시스턴트가 사용 가능한 페이지를 열고 강조하여 설명합니다. 동의 후에만 진행하며 작업은 실행하지 않습니다."],
  "Нет доступных уроков для этой панели.": ["No tutorials available for this panel.","此面板没有可用教程。","이 패널에 사용 가능한 튜토리얼이 없습니다."],
  "Завершить урок": ["Finish lesson","结束课程","수업 종료"],
  "Только навигация и пояснения. Esc — остановить управление.": ["Navigation and explanations only. Esc stops control.","仅导航和说明。Esc 停止控制。","탐색과 설명만 제공합니다. Esc로 제어를 중지합니다."],
  "Урок завершён.": ["Lesson finished.","课程已结束。","수업이 종료되었습니다."],
  "Первые шаги": ["First steps","入门","첫 단계"],
  "Команды и автоматизация": ["Commands and automation","命令与自动化","명령 및 자동화"],
  "Инфраструктура Orchestra": ["Orchestra infrastructure","Orchestra 基础设施","Orchestra 인프라"],
  "Личный ассистент": ["Personal assistant","个人助手","개인 어시스턴트"],
  "Обучение": ["Tutorials","教程","튜토리얼"],
  "Безопасность": ["Security","安全","보안"],
  "DarkIdentity и восстановление доступа": ["DarkIdentity and account recovery","DarkIdentity 与账户恢复","DarkIdentity 및 계정 복구"],
  "Интерактивное обучение и MCP": ["Interactive tutorials and MCP","交互教程与 MCP","대화형 튜토리얼 및 MCP"],
  "CloudDesk: распределённые стенды": ["CloudDesk: distributed labs","CloudDesk：分布式实验环境","CloudDesk: 분산 테스트 환경"],
  "Mobile, VRM и личный интеллект": ["Mobile, VRM and personal AI","Mobile、VRM 与个人 AI","Mobile, VRM 및 개인 AI"],
  "Подтверждение обслуживания": ["Confirm maintenance","确认维护","유지보수 확인"],
  "Сначала восстанавливаем службу. Только при подтверждённой локальной ошибке возможна переустановка той же версии.": ["Repair the service first. Reinstall the same version only after a confirmed local failure.","先修复服务，仅在确认本地故障后重新安装同一版本。","서비스를 먼저 복구하고 확인된 로컬 오류가 있을 때만 동일 버전을 재설치합니다."],
  "Восстановить службу обслуживания без переустановки.": ["Repair the maintenance service without reinstalling.","修复维护服务，无需重新安装。","재설치 없이 유지보수 서비스를 복구합니다."],
  "Установить проверенный новый релиз Orchestra.": ["Install the verified new Orchestra release.","安装已验证的 Orchestra 新版本。","검증된 새 Orchestra 릴리스를 설치합니다."],
  "Возможны перезапуски. База данных не откатывается. Проверьте резервную копию перед продолжением.": ["Restarts are possible. The database is not rolled back. Verify your backup before continuing.","可能重启，不回滚数据库。继续前请检查备份。","재시작될 수 있습니다. 데이터베이스는 롤백되지 않습니다. 계속하기 전에 백업을 확인하세요."],
  "План изменился. Подтвердите операцию заново.": ["The plan changed. Confirm again.","计划已更改，请重新确认。","계획이 변경되었습니다. 다시 확인하세요."],
  "Последняя операция": ["Last operation","最近操作","최근 작업"],
  "Ожидается проверка компонентов": ["Waiting for component verification","等待组件验证","구성 요소 검증 대기"],
  "Восстановление службы": ["Service recovery","服务恢复","서비스 복구"],
  "Журнал обслуживания": ["Maintenance history","维护日志","유지보수 기록"],
  "Последние 120 структурированных событий updater. Полный системный журнал доступен на доверенном VPS; секреты и необработанный вывод не передаются в панель.": ["Last 120 structured updater events. Full system logs are available on the trusted VPS; secrets and raw output are not sent to the panel.","最近 120 条结构化更新事件。完整系统日志位于可信 VPS，密钥和原始输出不会传到面板。","최근 120개의 구조화된 업데이트 이벤트입니다. 전체 시스템 로그는 신뢰된 VPS에 있으며 비밀과 원시 출력은 패널에 전송되지 않습니다."],
  "Нет сохранённых событий": ["No retained events","无保存事件","저장된 이벤트 없음"],
  "local-service-validation-failed": ["Local service validation failed","本地服务验证失败","로컬 서비스 검증 실패","Не пройдена проверка локальной службы"],
  "Send this comment to GitHub?": ["Send this comment to GitHub?","将此评论发送到 GitHub？","이 댓글을 GitHub에 보낼까요?","Отправить этот комментарий на GitHub?"],
  "Загрузка сведений о ветке…": ["Loading branch details…","正在加载分支详情…","브랜치 정보 로딩 중…"],
  "Нет сведений о ветке": ["No branch details","无分支详情","브랜치 정보 없음"],
  "Нет описания коммита": ["No commit message","无提交说明","커밋 메시지 없음"],
  "Впереди main": ["Ahead of main","领先 main","main보다 앞섬"],
  "Позади main": ["Behind main","落后 main","main보다 뒤처짐"],
  "Коммиты в сравнении": ["Commits in comparison","比较中的提交","비교 커밋"],
  "Изменённые файлы": ["Changed files","变更文件","변경 파일"],
  "Добавлено строк": ["Lines added","新增行","추가된 줄"],
  "Удалено строк": ["Lines deleted","删除行","삭제된 줄"],
  "GitHub ограничивает список файлов; значения относятся к доступной части сравнения.": ["GitHub limits the file list; values cover the available part of the comparison.","GitHub 限制文件列表，数值仅涵盖可用部分。","GitHub 파일 목록 제한으로 표시된 값은 비교 가능한 부분만 포함합니다."],
  "Затронутые модули": ["Affected modules","涉及模块","영향받은 모듈"],
  "База сравнения": ["Comparison base","比较基准","비교 기준"],
  "Получено": ["Fetched","获取时间","조회 시간"],
  "Полное сравнение на GitHub": ["Full comparison on GitHub","在 GitHub 查看完整比较","GitHub 전체 비교"],
  "Подробности загружаются только для выбранной ветки и кэшируются на сервере.": ["Details load only for the selected branch and are cached on the server.","仅加载所选分支详情并在服务器缓存。","선택한 브랜치의 정보만 조회하고 서버에 캐시합니다."],
  "Свернуть": ["Collapse","收起","접기"],
  "Открыта": ["Open","未完成","열림"],
  "В работе": ["In progress","进行中","진행 중"],
  "Завершена": ["Completed","已完成","완료"],
  "Локальная": ["Local","本地","로컬"],
  "Ожидает сверки": ["Reconciliation pending","等待核对","대조 대기"],
  "Новая задача": ["New task","新建任务","새 작업"],
  "Новое обсуждение": ["New discussion","新建讨论","새 토론"],
  "Создать локальную задачу": ["Create local task","创建本地任务","로컬 작업 만들기"],
  "Создать локальное обсуждение": ["Create local discussion","创建本地讨论","로컬 토론 만들기"],
  "Последняя синхронизация": ["Last sync","上次同步","최근 동기화"],
  "Все источники": ["All sources","所有来源","모든 출처"],
  "Все исполнители": ["All assignees","所有负责人","모든 담당자"],
  "Не назначен": ["Unassigned","未分配","미지정"],
  "Ответ на": ["Reply to","回复","답글 대상"],
  "GitHub unavailable · showing saved comments": ["GitHub unavailable · showing saved comments","GitHub 不可用，显示已保存评论","GitHub 연결 불가 · 저장된 댓글 표시","GitHub недоступен · сохранённые комментарии"],
  "Thread exceeds import limit. Open GitHub for full history.": ["Thread exceeds import limit. Open GitHub for full history.","讨论超过导入限制，请在 GitHub 查看完整历史。","가져오기 한도를 초과했습니다. 전체 기록은 GitHub에서 확인하세요.","Превышен лимит импорта. Полная история доступна в GitHub."],
  "Publish this title and description to the configured GitHub repository? Check for private information first.": ["Publish this title and description to the configured GitHub repository? Check for private information first.","将标题和描述发布到配置的 GitHub 仓库？请先检查隐私信息。","제목과 설명을 GitHub에 게시할까요? 먼저 비공개 정보를 확인하세요.","Опубликовать заголовок и описание в GitHub? Сначала проверьте, нет ли конфиденциальных данных."],
  "Verify the exact title and body on GitHub before linking. No new remote item is created. Existing duplicate links require manual review.": ["Verify the exact title and body on GitHub before linking. No new remote item is created. Existing duplicate links require manual review.","关联前核对 GitHub 标题和正文，不会新建远程条目，重复关联需人工检查。","연결 전 GitHub의 제목과 본문을 확인하세요. 새 원격 항목은 생성되지 않으며 중복 연결은 수동 검토가 필요합니다.","Перед связыванием сверьте заголовок и текст на GitHub. Новый объект не создаётся; дубликаты требуют ручной проверки."],
  "Редактировать пресет": ["Edit preset","编辑预设","프리셋 편집"],
  "Подтвердить запуск": ["Confirm execution","确认执行","실행 확인"],
  "Пресет изменился. Повторите подтверждение.": ["The preset changed. Confirm it again.","预设已更改，请重新确认。","프리셋이 변경되었습니다. 다시 확인하세요."],
  "Не удалось прочитать параметры пресета.": ["Could not read preset parameters.","无法读取预设参数。","프리셋 매개변수를 읽지 못했습니다."],
  "Неизвестная система координат.": ["Unknown coordinate space.","未知坐标系。","알 수 없는 좌표 공간입니다."],
  "Пресет хранит идентификатор команды и аргументы. Выполняется через авторизованный API.": ["A preset stores the command ID and arguments. It runs through the authorized API.","预设保存命令 ID 和参数，通过授权 API 执行。","프리셋은 명령 ID와 인수를 저장하며 인증된 API를 통해 실행됩니다."],
  "Read operating system, host and process information": ["Read operating system, host and process information","读取操作系统、主机和进程信息","운영 체제, 호스트 및 프로세스 정보 읽기","Сведения об операционной системе, компьютере и процессах"],
  "List running processes with their IDs and names": ["List running processes with their IDs and names","列出运行进程的 ID 和名称","실행 중인 프로세스의 ID와 이름 목록","Список запущенных процессов, их ID и имён"],
  "Read local storage volumes and free capacity": ["Read local storage volumes and free capacity","读取本地存储卷和剩余容量","로컬 저장소 및 여유 용량 읽기","Локальные накопители и свободное место"],
  "Read network adapters, addresses and interface speeds": ["Read network adapters, addresses and interface speeds","读取网络适配器、地址和接口速度","네트워크 어댑터, 주소 및 인터페이스 속도 읽기","Сетевые адаптеры, адреса и скорость интерфейсов"],
  "Read machine runtime and memory telemetry": ["Read machine runtime and memory telemetry","读取运行时间和内存遥测","컴퓨터 가동 시간 및 메모리 정보 읽기","Время работы компьютера и телеметрия памяти"],
  "Terminate an allowlisted process by PID; disabled by default": ["Terminate an allowlisted process by PID; disabled by default","按 PID 结束允许列表中的进程；默认禁用","허용 목록의 프로세스를 PID로 종료(기본 비활성화)","Завершить разрешённый процесс по PID; отключено по умолчанию"],
  "Create a short-lived launch proposal for local PC owner approval; never launches an app": ["Create a short-lived launch proposal for local PC owner approval; never launches an app","创建短期启动请求，由本地电脑所有者批准；不会启动应用","로컬 PC 소유자의 승인을 위한 단기 실행 제안 생성(앱 실행 없음)","Создать краткосрочное предложение запуска для владельца ПК; приложение не запускается"],
  "Процессы": ["Processes","进程","프로세스"],
  "Приложения": ["Applications","应用","애플리케이션"],
  "Сеть": ["Network","网络","네트워크"],
  "Звук": ["Audio","音频","오디오"],
  "Подсветка": ["Lighting","灯光","조명"],
  "Интеграции": ["Integrations","集成","연동"],
  "Мобильное управление": ["Mobile control","移动控制","모바일 제어"],
  "Другие команды": ["Other commands","其他命令","기타 명령"],
  "Только доступные": ["Available only","仅可用","사용 가능만"],
  "Доступен": ["Available","可用","사용 가능"],
  "Недоступен": ["Unavailable","不可用","사용 불가"],
  "Требует подтверждения": ["Approval required","需要确认","확인 필요"],
  "Команды не найдены": ["No matching commands","未找到命令","일치하는 명령 없음"],
  "Выбрать файл": ["Choose file","选择文件","파일 선택"],
  "Визуальный редактор": ["Visual editor","可视化编辑器","시각 편집기"],
  "Целевой процесс": ["Target process","目标进程","대상 프로세스"],
  "Система координат": ["Coordinate space","坐标系","좌표 공간"],
  "Область приложения": ["Application area","应用区域","앱 영역"],
  "Экран": ["Screen","屏幕","화면"],
  "Время, мс": ["Time, ms","时间（毫秒）","시간(ms)"],
  "Удалить шаг": ["Remove step","删除步骤","단계 삭제"],
  "Добавить шаг": ["Add step","添加步骤","단계 추가"],
  "Применить": ["Apply","应用","적용"],
  "Сведения о ПК": ["PC information","电脑信息","PC 정보"],
  "Диагностика системы": ["System diagnostics","系统诊断","시스템 진단"],
  "Состояние системы": ["System health","系统状态","시스템 상태"],
  "Инвентаризация оборудования": ["Hardware inventory","硬件清单","하드웨어 목록"],
  "Накопители": ["Storage drives","存储驱动器","저장 장치"],
  "Управление питанием": ["Power control","电源控制","전원 제어"],
  "Список процессов": ["Process list","进程列表","프로세스 목록"],
  "Диагностика процессов": ["Process diagnostics","进程诊断","프로세스 진단"],
  "Завершить процесс": ["Terminate process","结束进程","프로세스 종료"],
  "Запустить приложение": ["Launch application","启动应用","앱 실행"],
  "Сетевые адаптеры": ["Network adapters","网络适配器","네트워크 어댑터"],
  "Аудиоустройства": ["Audio devices","音频设备","오디오 장치"],
  "Состояние подсветки": ["Lighting status","灯光状态","조명 상태"],
  "Настроить подсветку": ["Set lighting","设置灯光","조명 설정"],
  "Проверка интеграций": ["Integration check","集成检查","연동 확인"],
  "Предложить запуск приложения": ["Propose application launch","提议启动应用","앱 실행 제안"],
  "Статус предложения запуска": ["Launch proposal status","启动提议状态","실행 제안 상태"],
  "Проверьте запущенные настольные приложения для входа.": ["Check running desktop applications to sign in.", "检查正在运行的桌面应用以登录。", "로그인할 실행 중인 데스크톱 앱을 확인하세요."],
  "Найти приложения Desktop": ["Find Desktop apps", "查找桌面应用", "데스크톱 앱 찾기"],
  "Нет доступных приложений Desktop. Запустите нужное приложение и повторите проверку.": ["No Desktop apps available. Start the app and check again.", "没有可用的桌面应用。启动所需应用并重试。", "사용 가능한 데스크톱 앱이 없습니다. 앱을 실행한 뒤 다시 확인하세요."],
  "Связь прервана. Показаны последние полученные данные.": ["Connection interrupted. Showing last received data.", "连接中断，显示最后收到的数据。", "연결이 끊겼습니다. 마지막으로 받은 데이터를 표시합니다."],
  "Сервер недоступен. Повторяем проверку.": ["Server unavailable. Retrying.", "服务器不可用，正在重试。", "서버에 연결할 수 없습니다. 다시 확인합니다."],
  "Связь с сервером установлена": ["Connected to server", "已连接服务器", "서버에 연결되었습니다."],
  "Войти через": ["Sign in with", "登录方式", "로그인 방법"],
  "Продолжить из Desktop": ["Continue from Desktop", "从桌面应用继续", "데스크톱 앱에서 계속"],
  "Вход из Desktop": ["Desktop sign-in", "桌面应用登录", "데스크톱 로그인"],
  "Поиск узла": ["Find node", "搜索节点", "노드 검색"],
  "Имя или идентификатор": ["Name or ID", "名称或 ID", "이름 또는 ID"],
  "Контрольные графы": ["Control graphs", "控制图", "제어 그래프"],
  "Карточки": ["Cards", "卡片", "카드"],
  "Таблица": ["Table", "表格", "표"],
  "Служба": ["Service", "服务", "서비스"],
  "Задачи": ["Tasks", "任务", "작업"],
  "Последний замер": ["Last measurement", "最后测量", "최근 측정"],
  "Отчёт": ["Report", "报告", "보고서"],
  "Копировать": ["Copy", "复制", "복사"],
  "Скопировано": ["Copied", "已复制", "복사됨"],
  "Мой QR друга": ["My friend QR","我的好友二维码","내 친구 QR"],
  "Добавление друга по QR": ["Add a friend by QR","扫码添加好友","QR로 친구 추가"],
  "QR содержит ссылку на публичный ID. Друг должен открыть профиль и отправить запрос; контакт появится после принятия.": ["The QR links to a public ID. Your friend must send a request, and the contact appears after acceptance.","二维码指向公开 ID。好友须发送请求，接受后建立联系。","QR에는 공개 ID 링크가 포함됩니다. 친구가 요청을 보내고 수락하면 연락처가 추가됩니다."],
  "Мобильное приложение: технический профиль устройства, сведения о сессии и отдельный выбор разрешений. Камера используется только для QR; отказ от необязательных прав не ограничивает обычный вход.": ["Mobile app: device technical profile, session details and separate permission choices. Camera is for QR only; refusing optional permissions does not block regular sign-in.","移动应用：设备技术信息、会话信息及独立权限选择。摄像头仅用于二维码；拒绝可选权限不影响正常登录。","모바일 앱: 기기 기술 정보, 세션 정보 및 별도 권한 선택. 카메라는 QR 전용이며 선택 권한을 거부해도 일반 로그인이 가능합니다."],
  "Главная": ["Home","首页","홈"],
  "Ваши устройства, коллектив и персональный ассистент.": ["Your devices, collective and personal assistant.","您的设备、集体和个人助手。","내 기기, 커뮤니티 및 개인 어시스턴트."],
  "Вход по QR-коду": ["QR sign-in","二维码登录","QR 로그인"],
  "Создать QR-код": ["Create QR code","创建二维码","QR 코드 생성"],
  "Откройте безопасность аккаунта на другом авторизованном устройстве и отсканируйте код или вставьте ссылку.": ["Open account security on another signed-in device and scan the code or paste the link.","在另一台已登录设备上打开账户安全，扫描二维码或粘贴链接。","다른 로그인된 기기의 계정 보안에서 코드를 스캔하거나 링크를 붙여넣으세요."],
  "Код сравнения": ["Comparison code","比对码","확인 코드"],
  "Ожидаем подтверждение…": ["Waiting for approval…","等待确认…","승인 대기 중…"],
  "QR-вход недоступен. Используйте обычный вход.": ["QR sign-in is unavailable. Use regular sign-in.","二维码登录不可用，请使用普通登录。","QR 로그인을 사용할 수 없습니다. 일반 로그인을 이용하세요."],
  "Запрос истёк или отклонён. Создайте новый QR-код.": ["Request expired or was rejected. Create a new QR code.","请求已过期或被拒绝，请创建新二维码。","요청이 만료되었거나 거부되었습니다. 새 QR 코드를 생성하세요."],
  "Скопируйте ссылку запроса": ["Copy the request link","复制请求链接","요청 링크 복사"],
  "Вставьте ссылку или идентификатор запроса": ["Paste request link or ID","粘贴请求链接或 ID","요청 링크 또는 ID 붙여넣기"],
  "Проверить запрос": ["Review request","检查请求","요청 확인"],
  "Сканировать QR": ["Scan QR","扫描二维码","QR 스캔"],
  "Сканер недоступен. Вставьте ссылку вручную.": ["Scanner unavailable. Paste the link manually.","扫描器不可用，请手动粘贴链接。","스캐너를 사용할 수 없습니다. 링크를 직접 붙여넣으세요."],
  "Подтверждайте только свой запрос. Сравните код с экраном входа.": ["Approve only your own request. Compare the code with the sign-in screen.","仅确认自己的请求，请与登录界面对比代码。","본인의 요청만 승인하세요. 로그인 화면의 코드를 비교하세요."],
  "Введите код сравнения": ["Enter comparison code","输入比对码","확인 코드 입력"],
  "Разрешить вход": ["Allow sign-in","允许登录","로그인 허용"],
  "Вход подтверждён.": ["Sign-in approved.","登录已确认。","로그인이 승인되었습니다."],
  "Сведения о клиенте": ["Client details","客户端信息","클라이언트 정보"],
  "Мобильное устройство": ["Mobile device","移动设备","모바일 기기"],
  "Планшет": ["Tablet","平板电脑","태블릿"],
  "Компьютер": ["Computer","计算机","컴퓨터"],
  "Тип устройства определяется по данным клиента.": ["Device type is inferred from client information.","设备类型根据客户端信息推断。","기기 유형은 클라이언트 정보로 추정됩니다."],
  "Открыть MysticEgo Mobile": ["Open MysticEgo Mobile","打开 MysticEgo Mobile","MysticEgo Mobile 열기"],
  "Приложение для Android": ["Android app","Android 应用","Android 앱"],
  "Если приложение уже установлено, откройте его. Или продолжайте в браузере.": ["If the app is installed, open it. Or continue in your browser.","如果已安装应用，请打开它；也可以继续使用浏览器。","앱이 설치되어 있다면 열거나 브라우저에서 계속하세요."],
  "Открыть приложение": ["Open app","打开应用","앱 열기"],
  "Установка Android": ["Android installation","Android 安装","Android 설치"],
  "Продолжить в браузере": ["Continue in browser","继续使用浏览器","브라우저에서 계속"],
  "Android-клиент использует существующий личный кабинет и авторизацию MysticEgo.": ["The Android client uses the existing MysticEgo account and authentication.","Android 客户端使用现有 MysticEgo 账户与身份验证。","Android 클라이언트는 기존 MysticEgo 계정과 인증을 사용합니다."],
  "Публичная подписанная APK пока не выпущена. Проверяйте официальные релизы.": ["A signed public APK has not been released yet. Check official releases.","签名的公开 APK 尚未发布，请查看官方版本。","공개 서명 APK는 아직 출시되지 않았습니다. 공식 릴리스를 확인하세요."],
  "Официальные релизы": ["Official releases","官方版本","공식 릴리스"],
  "Язык": [
    "Language",
    "语言",
    "언어"
  ],
  "Шрифт": [
    "Font",
    "字体",
    "글꼴"
  ],
  "Современный": [
    "Modern",
    "现代",
    "모던"
  ],
  "Редакционный": [
    "Editorial",
    "典雅",
    "클래식"
  ],
  "Системный": [
    "System",
    "系统",
    "시스템"
  ],
  "Моноширинный": [
    "Monospace",
    "等宽",
    "고정폭"
  ],
  "Настройки": [
    "Settings",
    "设置",
    "설정"
  ],
  "Тема": [
    "Theme",
    "主题",
    "테마"
  ],
  "Тёмная": [
    "Dark",
    "深色",
    "어두운"
  ],
  "Светлая": [
    "Light",
    "浅色",
    "밝은"
  ],
  "Как в системе": [
    "System default",
    "跟随系统",
    "시스템 기본값"
  ],
  "Тема и интерфейс": [
    "Theme and interface",
    "主题与界面",
    "테마 및 인터페이스"
  ],
  "Тема, палитра и эффекты оформления": [
    "Theme, palette and visual effects",
    "主题、配色与视觉效果",
    "테마, 색상 및 시각 효과"
  ],
  "Сбросить оформление": [
    "Reset appearance",
    "重置外观",
    "외관 초기화"
  ],
  "Анимации": [
    "Animations",
    "动画",
    "애니메이션"
  ],
  "Обычные": [
    "Normal",
    "正常",
    "일반"
  ],
  "Минимальные": [
    "Minimal",
    "最少",
    "최소"
  ],
  "Выключены": [
    "Off",
    "关闭",
    "끄기"
  ],
  "Переходы": [
    "Transitions",
    "过渡",
    "전환"
  ],
  "Мягкое появление": [
    "Flow",
    "流畅出现",
    "부드럽게 나타나기"
  ],
  "Растворение": [
    "Fade",
    "淡入淡出",
    "페이드"
  ],
  "Скольжение": [
    "Slide",
    "滑动",
    "슬라이드"
  ],
  "Масштабирование": [
    "Scale",
    "缩放",
    "확대/축소"
  ],
  "Плотность": [
    "Density",
    "密度",
    "밀도"
  ],
  "Комфортная": [
    "Comfortable",
    "舒适",
    "편안함"
  ],
  "Компактная": [
    "Compact",
    "紧凑",
    "간결함"
  ],
  "Текст": [
    "Text",
    "文字",
    "텍스트"
  ],
  "Обычный": [
    "Normal",
    "正常",
    "일반"
  ],
  "Крупный": [
    "Large",
    "大号",
    "크게"
  ],
  "Насыщенный": [
    "Immersive",
    "沉浸式",
    "몰입형"
  ],
  "Упрощённый": [
    "Simplified",
    "简约",
    "간결형"
  ],
  "Пейзажи, глубина и мягкое свечение": [
    "Scenery, depth and soft glow",
    "风景、层次与柔光",
    "풍경, 깊이와 은은한 빛"
  ],
  "Чистые поверхности и спокойная сетка": [
    "Clean surfaces and a calm grid",
    "简洁表面与柔和网格",
    "깔끔한 표면과 차분한 격자"
  ],
  "Стиль интерфейса": [
    "Interface style",
    "界面风格",
    "인터페이스 스타일"
  ],
  "Насыщенный стиль": [
    "Immersive style",
    "沉浸式风格",
    "몰입형 스타일"
  ],
  "Тёмная тема": [
    "Dark theme",
    "深色主题",
    "어두운 테마"
  ],
  "Светлая тема": [
    "Light theme",
    "浅色主题",
    "밝은 테마"
  ],
  "Неоновые эффекты (насыщенный стиль)": [
    "Neon effects (immersive)",
    "霓虹效果（沉浸式）",
    "네온 효과 (몰입형)"
  ],
  "Анимация фонового свечения": [
    "Animated background glow",
    "动态背景光",
    "배경 발광 애니메이션"
  ],
  "Неоновая волна": [
    "Neon wave",
    "霓虹波",
    "네온 물결"
  ],
  "Градиент по затухающей сетке": [
    "Fading grid gradient",
    "渐隐网格渐变",
    "페이드 격자 그라데이션"
  ],
  "Свет по контуру кнопок": [
    "Button outline glow",
    "按钮轮廓光",
    "버튼 테두리 발광"
  ],
  "Яркость": [
    "Brightness",
    "亮度",
    "밝기"
  ],
  "Предпросмотр кнопки": [
    "Button preview",
    "按钮预览",
    "버튼 미리보기"
  ],
  "Палитра": [
    "Palette",
    "配色",
    "팔레트"
  ],
  "Своя палитра": [
    "Custom palette",
    "自定义配色",
    "사용자 지정 팔레트"
  ],
  "Основной цвет": [
    "Primary color",
    "主色",
    "기본 색상"
  ],
  "Второй цвет": [
    "Secondary color",
    "辅助色",
    "보조 색상"
  ],
  "Ирис": [
    "Iris",
    "鸢尾",
    "아이리스"
  ],
  "Нефрит": [
    "Jade",
    "翡翠",
    "제이드"
  ],
  "Янтарь": [
    "Amber",
    "琥珀",
    "앰버"
  ],
  "Арктика": [
    "Arctic",
    "极地",
    "아틱"
  ],
  "Роза": [
    "Rose",
    "玫瑰",
    "로즈"
  ],
  "Лайм": [
    "Lime",
    "青柠",
    "라임"
  ],
  "Индиго": [
    "Indigo",
    "靛蓝",
    "인디고"
  ],
  "Коралл": [
    "Coral",
    "珊瑚",
    "코랄"
  ],
  "Сталь": [
    "Steel",
    "钢蓝",
    "스틸"
  ],
  "Оркестр": [
    "Orchestra",
    "Orchestra",
    "Orchestra"
  ],
  "Управление экосистемой": [
    "Ecosystem management",
    "生态系统管理",
    "생태계 관리"
  ],
  "Управление организацией": [
    "Organization management",
    "组织管理",
    "조직 관리"
  ],
  "Управление площадкой": [
    "Site management",
    "场地管理",
    "사이트 관리"
  ],
  "Рабочая станция": [
    "Workstation",
    "工作站",
    "워크스테이션"
  ],
  "Личное пространство": [
    "Personal space",
    "个人空间",
    "개인 공간"
  ],
  "Рабочая область": [
    "Workspace",
    "工作区",
    "작업 공간"
  ],
  "Обзор": [
    "Overview",
    "概览",
    "개요"
  ],
  "Узлы сети": [
    "Network nodes",
    "网络节点",
    "네트워크 노드"
  ],
  "Быстрые команды": [
    "Quick commands",
    "快捷命令",
    "빠른 명령"
  ],
  "Автоматизация": [
    "Automation",
    "自动化",
    "자동화"
  ],
  "Комплект Agent": [
    "Agent package",
    "Agent 安装包",
    "Agent 패키지"
  ],
  "Развёртывание": [
    "Deployment",
    "部署",
    "배포"
  ],
  "Обновления Agent": [
    "Agent updates",
    "Agent 更新",
    "Agent 업데이트"
  ],
  "Организации": [
    "Organizations",
    "组织",
    "조직"
  ],
  "Команда разработки": [
    "Development team",
    "开发团队",
    "개발 팀"
  ],
  "Коллектив": [
    "Community",
    "社区",
    "커뮤니티"
  ],
  "Мой компьютер": [
    "My computer",
    "我的电脑",
    "내 컴퓨터"
  ],
  "Ассистент": [
    "Assistant",
    "助手",
    "어시스턴트"
  ],
  "Аватар VRM": [
    "VRM avatar",
    "VRM 形象",
    "VRM 아바타"
  ],
  "Тема VRM": [
    "VRM theme",
    "VRM 主题",
    "VRM 테마"
  ],
  "Система": [
    "System",
    "系统",
    "시스템"
  ],
  "Журнал действий": [
    "Activity log",
    "活动日志",
    "활동 로그"
  ],
  "Диагностика": [
    "Diagnostics",
    "诊断",
    "진단"
  ],
  "Ветки GitHub": [
    "GitHub branches",
    "GitHub 分支",
    "GitHub 브랜치"
  ],
  "Скачать CloudDesk": [
    "Download CloudDesk",
    "下载 CloudDesk",
    "CloudDesk 다운로드"
  ],
  "Инфраструктура": [
    "Infrastructure",
    "基础设施",
    "인프라"
  ],
  "Сервисы": [
    "Services",
    "服务",
    "서비스"
  ],
  "ИИ и речь": [
    "AI and speech",
    "AI 与语音",
    "AI 및 음성"
  ],
  "История доступности": ["Availability history","可用性历史","가용성 기록"],
  "Проверки подключения к хранилищу Orchestra": ["Orchestra database connection checks","Orchestra 数据库连接检查","Orchestra 데이터베이스 연결 확인"],
  "Обновить статус": ["Refresh status","刷新状态","상태 새로고침"],
  "Провайдер хранилища": ["Database provider","数据库引擎","데이터베이스 엔진"],
  "Успешные проверки": ["Successful checks","成功的检查","성공한 확인"],
  "Связь с Orchestra прервана. Показаны последние замеры.": ["Connection to Orchestra lost. Showing the most recent checks.","与 Orchestra 的连接已断开。显示最近的检查结果。","Orchestra 연결이 끊겼습니다. 최근 확인 결과를 표시합니다."],
  "Не удалось получить историю замеров.": ["Could not load check history.","无法加载检查历史。","확인 기록을 불러오지 못했습니다."],
  "Загружаем историю замеров…": ["Loading check history…","正在加载检查历史…","확인 기록을 불러오는 중…"],
  "Первый замер ещё не получен.": ["Waiting for the first check.","正在等待首次检查。","첫 번째 확인을 기다리는 중입니다."],
  "История недоступна на этой версии Orchestra.": ["This version of Orchestra does not provide check history.","此版本的 Orchestra 不提供检查历史。","이 버전의 Orchestra에서는 확인 기록을 제공하지 않습니다."],
  "Показать замеры": ["Show checks","显示检查结果","확인 결과 보기"],
  "Последние проверки подключения": ["Recent connection checks","最近的连接检查","최근 연결 확인"],
  "Время проверки": ["Checked at","检查时间","확인 시간"],
  "Подключение доступно": ["Connected","连接正常","연결 정상"],
  "Ошибка подключения": ["Connection failed","连接失败","연결 실패"],
  "Базы данных": [
    "Databases",
    "数据库",
    "데이터베이스"
  ],
  "Метрики": [
    "Metrics",
    "指标",
    "지표"
  ],
  "Мой профиль": [
    "My profile",
    "我的个人资料",
    "내 프로필"
  ],
  "Аккаунт": [
    "Account",
    "账户",
    "계정"
  ],
  "Выйти": [
    "Sign out",
    "退出登录",
    "로그아웃"
  ],
  "Открыть меню": [
    "Open menu",
    "打开菜单",
    "메뉴 열기"
  ],
  "Закрыть меню": [
    "Close menu",
    "关闭菜单",
    "메뉴 닫기"
  ],
  "Главная навигация": [
    "Main navigation",
    "主导航",
    "주 탐색"
  ],
  "Навигация MysticEgo": [
    "MysticEgo navigation",
    "MysticEgo 导航",
    "MysticEgo 탐색"
  ],
  "Студия и команда": [
    "Studio and team",
    "工作室与团队",
    "스튜디오 및 팀"
  ],
  "Страница не найдена": [
    "Page not found",
    "页面未找到",
    "페이지를 찾을 수 없음"
  ],
  "К обзору": [
    "Back to overview",
    "返回概览",
    "개요로 돌아가기"
  ],
  "Проверяем доступ…": [
    "Checking access…",
    "正在检查权限…",
    "접근 권한 확인 중…"
  ],
  "Кабинет автора": ["Creator Hub","创作者中心","크리에이터 센터"],
  "Сервер входа пока не отвечает. Повторим проверку автоматически.": [
    "The sign-in server isn’t responding. We’ll retry automatically.",
    "登录服务器暂时无响应。我们将自动重试。",
    "로그인 서버가 응답하지 않습니다. 자동으로 다시 시도합니다."
  ],
  "Не удалось восстановить вход за две минуты. Повторите проверку, когда сервер будет доступен.": [
    "Sign-in could not be restored within two minutes. Retry when the server is available.",
    "两分钟内未能恢复登录。请在服务器可用后重试。",
    "2분 안에 로그인을 복원하지 못했습니다. 서버가 준비되면 다시 시도하세요."
  ],
  "В другой вкладке сменился аккаунт. Войдите заново.": [
    "The account changed in another tab. Sign in again.",
    "其他标签页中已切换账号。请重新登录。",
    "다른 탭에서 계정이 변경되었습니다. 다시 로그인하세요."
  ],
  "Восстановление входа": [
    "Restoring sign-in",
    "恢复登录",
    "로그인 복원"
  ],
  "Повторить": [
    "Retry",
    "重试",
    "다시 시도"
  ],
  "Войти заново": [
    "Sign in again",
    "重新登录",
    "다시 로그인"
  ],
  "Гостевой сеанс": [
    "Guest session",
    "访客会话",
    "게스트 세션"
  ],
  "Создать аккаунт": [
    "Create account",
    "创建账户",
    "계정 만들기"
  ],
  "Войти в MysticEgo": [
    "Sign in to MysticEgo",
    "登录 MysticEgo",
    "MysticEgo 로그인"
  ],
  "Режим авторизации": [
    "Authentication mode",
    "登录方式",
    "인증 모드"
  ],
  "Вход": [
    "Sign in",
    "登录",
    "로그인"
  ],
  "Регистрация": [
    "Registration",
    "注册",
    "가입"
  ],
  "Логин": [
    "Username",
    "用户名",
    "사용자 이름"
  ],
  "Пароль": [
    "Password",
    "密码",
    "비밀번호"
  ],
  "Игровой никнейм": [
    "Game nickname",
    "游戏昵称",
    "게임 닉네임"
  ],
  "Скрыть пароль": [
    "Hide password",
    "隐藏密码",
    "비밀번호 숨기기"
  ],
  "Показать пароль": [
    "Show password",
    "显示密码",
    "비밀번호 표시"
  ],
  "Минимум 12 символов": [
    "At least 12 characters",
    "至少 12 个字符",
    "최소 12자"
  ],
  "Минимум 15 символов": ["At least 15 characters","至少 15 个字符","최소 15자"],
  "Принимаю": [
    "I accept the",
    "我接受",
    "동의합니다:"
  ],
  "условия использования": [
    "terms of use",
    "使用条款",
    "이용약관"
  ],
  "Как обрабатываются данные": [
    "How data is processed",
    "数据处理方式",
    "데이터 처리 방식"
  ],
  "Загружаем документы регистрации…": [
    "Loading registration documents…",
    "正在加载注册文件…",
    "가입 문서 불러오는 중…"
  ],
  "Подождите…": [
    "Please wait…",
    "请稍候…",
    "잠시만 기다려 주세요…"
  ],
  "Войти": [
    "Sign in",
    "登录",
    "로그인"
  ],
  "Адрес авторизации": [
    "Authentication address",
    "认证地址",
    "인증 주소"
  ],
  "API авторизации": [
    "Authentication API",
    "认证 API",
    "인증 API"
  ],
  "Войти в аккаунт": [
    "Sign in to account",
    "登录账户",
    "계정 로그인"
  ],
  "Временный аккаунт гостя": [
    "Temporary guest account",
    "临时访客账户",
    "임시 게스트 계정"
  ],
  "Панель организации": [
    "Organization panel",
    "组织面板",
    "조직 패널"
  ],
  "Панель клуба": [
    "Club panel",
    "俱乐部面板",
    "클럽 패널"
  ],
  "Рабочая станция клуба": [
    "Club workstation",
    "俱乐部工作站",
    "클럽 워크스테이션"
  ],
  "Личный профиль MysticEgo": [
    "MysticEgo personal profile",
    "MysticEgo 个人资料",
    "MysticEgo 개인 프로필"
  ],
  "Студия": [
    "Studio",
    "工作室",
    "스튜디오"
  ],
  "Разработчик": [
    "Developer",
    "开发者",
    "개발자"
  ],
  "Лицензия": [
    "License",
    "许可证",
    "라이선스"
  ],
  "Вход в панель": [
    "Sign in to panel",
    "登录面板",
    "패널 로그인"
  ],
  "Настройки не синхронизированы": [
    "Preferences not synchronized",
    "设置未同步",
    "설정이 동기화되지 않음"
  ],
  "Проверяем сохранённую сессию. Если сервер ещё запускается, вход восстановится автоматически.": [
    "Checking the saved session. Sign-in will resume automatically when the server is ready.",
    "正在检查已保存的会话。服务器就绪后将自动恢复登录。",
    "저장된 세션을 확인 중입니다. 서버가 준비되면 자동으로 로그인합니다."
  ],
  "Страницы MysticEgo": [
    "MysticEgo pages",
    "MysticEgo 页面",
    "MysticEgo 페이지"
  ],
  "Исходный код": [
    "Source code",
    "源代码",
    "소스 코드"
  ],
  "Лицензия кода": [
    "Code license",
    "代码许可证",
    "코드 라이선스"
  ],
  "Над чем работаем": [
    "Our projects",
    "我们的项目",
    "프로젝트"
  ],
  "Присоединиться к разработке": [
    "Join development",
    "参与开发",
    "개발 참여"
  ],
  "Партнёрство и финансирование": [
    "Partnership and funding",
    "合作与融资",
    "파트너십 및 자금 조달"
  ],
  "Проекты и опыт": [
    "Projects and experience",
    "项目与经验",
    "프로젝트 및 경험"
  ],
  "Технический стек": [
    "Technology stack",
    "技术栈",
    "기술 스택"
  ],
  "На связи": [
    "Get in touch",
    "联系我们",
    "연락처"
  ],
  "Идеи, которые хочу развивать": [
    "Ideas to develop",
    "未来发展构想",
    "발전시키고 싶은 아이디어"
  ],
  "Основные условия": [
    "Key terms",
    "主要条款",
    "주요 조건"
  ],
  "Коммерческое использование": [
    "Commercial use",
    "商业使用",
    "상업적 사용"
  ],
  "Полный оригинальный текст": [
    "Full original text",
    "完整原文",
    "전체 원문"
  ],
  "Содержание": [
    "Contents",
    "目录",
    "목차"
  ],
  "Читать лицензию": [
    "Read license",
    "阅读许可证",
    "라이선스 읽기"
  ],
  "Скачать текст": [
    "Download text",
    "下载文本",
    "텍스트 다운로드"
  ],
  "Запросить разрешение": [
    "Request permission",
    "申请许可",
    "권한 요청"
  ],
  "Условия сотрудничества": [
    "Commercial arrangements",
    "合作条款",
    "협력 조건"
  ],
  "Предыдущие версии и сторонние компоненты": [
    "Previous versions and third-party components",
    "旧版本与第三方组件",
    "이전 버전 및 타사 구성 요소"
  ],
  "MysticEgo / Правовая информация": [
    "MysticEgo / Legal information",
    "MysticEgo / 法律信息",
    "MysticEgo / 법률 정보"
  ],
  "Личное использование": [
    "Personal use",
    "个人使用",
    "개인 사용"
  ],
  "Изменение и распространение": [
    "Modification and distribution",
    "修改与分发",
    "수정 및 배포"
  ],
  "Студия VRM": [
    "VRM Studio",
    "VRM 工作室",
    "VRM 스튜디오"
  ],
  "Сцена": [
    "Scene",
    "场景",
    "장면"
  ],
  "Модель и движения": [
    "Model and motions",
    "模型与动作",
    "모델 및 동작"
  ],
  "Движение": [
    "Motion",
    "动作",
    "동작"
  ],
  "Сохранить аватар": [
    "Save avatar",
    "保存形象",
    "아바타 저장"
  ],
  "Чат с ассистентом": [
    "Assistant chat",
    "助手聊天",
    "어시스턴트 채팅"
  ],
  "На рабочий стол": [
    "Move to desktop",
    "移至桌面",
    "바탕 화면으로 이동"
  ],
  "Уведомления": [
    "Notifications",
    "通知",
    "알림"
  ],
  "Пользователи": [
    "Users",
    "用户",
    "사용자"
  ],
  "Оборудование": [
    "Hardware",
    "硬件",
    "하드웨어"
  ],
  "Программное обеспечение": [
    "Software",
    "软件",
    "소프트웨어"
  ],
  "Записи": [
    "Records",
    "记录",
    "기록"
  ],
  "Сохранить": [
    "Save",
    "保存",
    "저장"
  ],
  "Отмена": [
    "Cancel",
    "取消",
    "취소"
  ],
  "Обновить": [
    "Refresh",
    "刷新",
    "새로 고침"
  ],
  "Удалить": [
    "Delete",
    "删除",
    "삭제"
  ],
  "Добавить": [
    "Add",
    "添加",
    "추가"
  ],
  "Поиск": [
    "Search",
    "搜索",
    "검색"
  ],
  "permission.avatar-desktop": [
    "Desktop avatar",
    "桌面虚拟形象",
    "데스크톱 아바타",
    "Аватар на рабочем столе"
  ],
  "permission.browser-control": [
    "Browser control",
    "浏览器控制",
    "브라우저 제어",
    "Управление браузером"
  ],
  "permission.desktop-control": [
    "Desktop applications",
    "桌面应用控制",
    "데스크톱 앱 제어",
    "Управление приложениями"
  ],
  "permission.screen-capture": [
    "Screen capture",
    "屏幕捕获",
    "화면 캡처",
    "Захват экрана"
  ],
  "permission.recording": [
    "Record actions",
    "录制操作",
    "동작 기록",
    "Запись действий"
  ],
  "permission.replay": [
    "Replay scenarios",
    "重放场景",
    "시나리오 재생",
    "Воспроизведение сценариев"
  ],
  "permission.peripherals": [
    "Peripheral settings",
    "外设设置",
    "주변기기 설정",
    "Настройка периферии"
  ],
  "permission.vendor-updates": [
    "Driver and vendor updates",
    "驱动与厂商软件更新",
    "드라이버 및 제조사 업데이트",
    "Обновления драйверов и ПО"
  ],
  "permission.game-control": [
    "Game control",
    "游戏控制",
    "게임 제어",
    "Управление играми"
  ],
  "Безопасность аккаунта": [
    "Account security",
    "账户安全",
    "계정 보안"
  ],
  "Сессии, документы и разрешения устройств": [
    "Sessions, documents and device permissions",
    "会话、文件与设备权限",
    "세션, 문서 및 기기 권한"
  ],
  "Активные сессии": [
    "Active sessions",
    "活动会话",
    "활성 세션"
  ],
  "Сессия считается активной до выхода, отзыва или истечения срока. Последняя активность — время обновления токена.": [
    "A session remains active until sign-out, revocation or expiry. Last activity means last token refresh.",
    "会话在退出、撤销或到期前有效。最后活动时间为令牌刷新时间。",
    "로그아웃, 취소 또는 만료 전까지 세션이 유지됩니다. 마지막 활동은 토큰 갱신 시간입니다."
  ],
  "Текущая сессия": [
    "Current session",
    "当前会话",
    "현재 세션"
  ],
  "Старая сессия": [
    "Legacy session",
    "旧版会话",
    "이전 세션"
  ],
  "Другая сессия": [
    "Other session",
    "其他会话",
    "다른 세션"
  ],
  "Неизвестное устройство": [
    "Unknown device",
    "未知设备",
    "알 수 없는 기기"
  ],
  "Последняя активность": [
    "Last activity",
    "最后活动",
    "마지막 활동"
  ],
  "Создана": [
    "Created",
    "创建时间",
    "생성 시간"
  ],
  "Истекает": [
    "Expires",
    "到期时间",
    "만료 시간"
  ],
  "Завершить сессию": [
    "End session",
    "结束会话",
    "세션 종료"
  ],
  "Завершить все остальные сессии": [
    "End all other sessions",
    "结束其他所有会话",
    "다른 모든 세션 종료"
  ],
  "Все остальные устройства выйдут из аккаунта. Текущая сессия сохранится.": [
    "All other sessions will be signed out. This session will remain active.",
    "其他所有会话将退出登录。当前会话将保留。",
    "다른 모든 세션이 로그아웃됩니다. 현재 세션은 유지됩니다."
  ],
  "Подтвердите завершение выбранной сессии.": [
    "Confirm ending the selected session.",
    "确认结束选定会话。",
    "선택한 세션의 종료를 확인하세요."
  ],
  "Подтвердить": [
    "Confirm",
    "确认",
    "확인"
  ],
  "Документы и разрешения аккаунта": [
    "Account documents and permissions",
    "账户文件与权限",
    "계정 문서 및 권한"
  ],
  "Актуальные документы приняты.": [
    "Current documents accepted.",
    "已接受当前文件。",
    "최신 문서에 동의했습니다."
  ],
  "Необходимо ознакомиться с актуальными документами.": [
    "Review the current documents.",
    "请查阅当前文件。",
    "최신 문서를 확인하세요."
  ],
  "Подтверждаю ознакомление с условиями, политикой обработки данных и лицензией.": [
    "I accept the terms, privacy notice and license.",
    "我接受使用条款、隐私声明和许可证。",
    "이용약관, 개인정보 처리 안내 및 라이선스에 동의합니다."
  ],
  "Выберите возможности. Разрешение конкретного устройства потребуется отдельно.": [
    "Choose optional features. Each device requires separate approval.",
    "选择可选功能。每台设备需要单独授权。",
    "선택 기능을 설정하세요. 각 기기에는 별도 승인이 필요합니다."
  ],
  "Разрешения ассистента": [
    "Assistant permissions",
    "助手权限",
    "어시스턴트 권한"
  ],
  "Разрешения устройств": [
    "Device permissions",
    "设备权限",
    "기기 권한"
  ],
  "Отозвать разрешение": [
    "Revoke permission",
    "撤销权限",
    "권한 취소"
  ],
  "Нет подтверждённых разрешений устройств.": [
    "No approved device permissions.",
    "没有已批准的设备权限。",
    "승인된 기기 권한이 없습니다."
  ],
  "Условия": [
    "Terms",
    "条款",
    "약관"
  ],
  "Обработка данных": [
    "Privacy notice",
    "隐私声明",
    "개인정보 처리 안내"
  ],
  "Настройки приватности": ["Privacy settings","隐私设置","개인정보 설정"],
  "Для входа и сохранения настроек используются необходимые данные браузера. Рекламные и аналитические cookies не используются.": ["Essential browser storage is used for sign-in and preferences. Advertising and analytics cookies are not used.","登录和保存设置仅使用必要的浏览器数据。不使用广告或分析 Cookie。","로그인과 설정 저장에 필수 브라우저 데이터만 사용합니다. 광고 및 분석 쿠키는 사용하지 않습니다."],
  "Разрешить проверку подключённых приложений MysticEgo на этом устройстве. Возможен системный запрос доступа к локальной сети.": ["Allow discovery of MysticEgo apps on this device. Your system may request local network access.","允许发现此设备上的 MysticEgo 应用。系统可能请求访问本地网络。","이 기기에서 MysticEgo 앱을 검색하도록 허용합니다. 시스템이 로컬 네트워크 접근 권한을 요청할 수 있습니다."],
  "Только необходимые": ["Essential only","仅必要项","필수 항목만"],
  "Сохранить настройки": ["Save preferences","保存设置","설정 저장"],
  "Как установить": ["Installation guide","安装指南","설치 안내"],
  "Установка": ["Installation","安装","설치"],
  "Браузер не поддерживается": ["Unsupported browser","浏览器不受支持","지원하지 않는 브라우저"],
  "Вход доступен в Mozilla Firefox, Яндекс Браузере, Microsoft Edge и Google Chrome.": ["Sign-in is supported in Firefox, Yandex Browser, Edge and Chrome.","支持使用 Firefox、Yandex Browser、Edge 和 Chrome 登录。","Firefox, Yandex Browser, Edge, Chrome에서 로그인할 수 있습니다."],
  "Откройте этот адрес в одном из поддерживаемых браузеров.": ["Open this address in a supported browser.","请使用受支持的浏览器打开此地址。","지원하는 브라우저에서 이 주소를 열어 주세요."],
  "О проекте MysticEgo": ["About MysticEgo","关于 MysticEgo","MysticEgo 소개"],
  "Обновления MysticEgo": ["MysticEgo updates","MysticEgo 更新","MysticEgo 업데이트"],
  "Доступна новая версия": ["New version available","新版本已就绪","새 버전 사용 가능"],
  "Сохраните текущую работу и обновите страницу, чтобы открыть новую версию.": ["Save your work and reload the page to use the new version.","请保存当前工作并刷新页面以使用新版本。","작업을 저장한 후 페이지를 새로 고쳐 새 버전을 사용하세요."],
  "Обновить страницу": ["Reload page","刷新页面","페이지 새로 고침"],
  "Что нового": ["What's new","版本亮点","새로운 기능"],
  "Закрыть": ["Close","关闭","닫기"],
  "MysticEgo стал лучше. Узнайте, что изменилось в этой версии.": ["Discover the improvements in this MysticEgo release.","探索 MysticEgo 本次版本更新的亮点。","이번 MysticEgo 업데이트의 개선 사항을 확인하세요."],
  "Изменения версии": ["Release notes","版本说明","릴리스 노트"],
  "Описание релиза доступно на русском языке.": ["The release notes are currently available in Russian.","版本说明目前仅提供俄语。","현재 릴리스 노트는 러시아어로 제공됩니다."],
  "Спасибо, что используете MysticEgo.": ["Thank you for using MysticEgo.","感谢使用 MysticEgo。","MysticEgo를 이용해 주셔서 감사합니다."],
  "Ознакомился": ["Got it","了解了","확인"],
  "Меню аккаунта": ["Account menu","账户菜单","계정 메뉴"],
  "Бизнес-граф": ["Business topology","业务拓扑","비즈니스 구조"],
  "Development": ["Development","开发","개발","Разработка"],
  "Tasks & discussions": ["Tasks & discussions","任务与讨论","작업 및 토론","Задачи и обсуждения"],
  "AI и речь": ["AI and speech","AI 与语音","AI 및 음성"],
  "Мониторинг": ["Monitoring","监控","모니터링"],
  "Макро контроль": ["Infrastructure overview","全局监控","전체 인프라 모니터링"],
  "Микро контроль": ["Service detail","服务监控","서비스 상세 모니터링"],
  "Автотесты": ["Self-tests","自检","자가 진단"],
  "Capacity & resilience": ["Capacity & resilience","容量与韧性","용량 및 복원력","Мощность и отказоустойчивость"],
  "Development team access required.": ["Development team access required.","仅开发团队可访问。","개발 팀 권한이 필요합니다.","Требуется доступ команды разработки."],
  "Скачивание CloudDesk доступно команде разработки.": ["CloudDesk downloads are available to the development team.","CloudDesk 下载仅对开发团队开放。","CloudDesk 다운로드는 개발 팀만 이용할 수 있습니다."],
  "Оркестр MysticEgo": ["MysticEgo Orchestra","MysticEgo Orchestra","MysticEgo Orchestra"],
  "Обзор организации": ["Organization overview","组织概览","조직 개요"],
  "Обзор площадки": ["Site overview","场地概览","사이트 개요"],
  "Организации, площадки и состояние сети в едином пространстве.": ["Organizations, sites and network status in one workspace.","集中查看组织、场地和网络状态。","한 작업 공간에서 조직, 사이트 및 네트워크 상태를 확인합니다."],
  "Доступные организации и площадки сети MysticEgo.": ["Accessible organizations and sites in the MysticEgo network.","MysticEgo 网络中的可用组织与场地。","MysticEgo 네트워크에서 접근 가능한 조직 및 사이트."],
  "Топология сети": ["Network topology","网络拓扑","네트워크 구조"],
  "Состояние организаций": ["Organization status","组织状态","조직 상태"],
  "Участники и площадки": ["Members and sites","成员与场地","구성원 및 사이트"],
  "CPU Оркестра · 1 мин": ["Orchestra CPU · 1 min","Orchestra CPU · 1 分钟","Orchestra CPU · 1분"],
  "Граф бизнес-логики": ["Business topology","业务拓扑","비즈니스 구조"],
  "Организации, площадки, рабочие станции и их принадлежность": ["Organizations, sites, workstations and their relationships","组织、场地、工作站及其归属关系","조직, 사이트, 워크스테이션 및 소속 관계"],
  "Топология": ["Topology","拓扑","구조"],
  "Выберите узел": ["Select a node","选择节点","노드 선택"],
  "Рабочая станция MysticEgo": ["MysticEgo workstation","MysticEgo 工作站","MysticEgo 워크스테이션"],
  "Мониторинг и управление доступными устройствами и командами.": ["Monitor and manage available devices and commands.","监控和管理可用设备与命令。","사용 가능한 기기와 명령을 모니터링하고 관리합니다."],
  "Состояние узлов": ["Node status","节点状态","노드 상태"],
  "Узлы пока не зарегистрированы": ["No registered nodes yet","尚未注册节点","등록된 노드가 없습니다"],
  "Активные агенты": ["Active agents","活跃代理","활성 에이전트"],
  "Агенты не подключены": ["No connected agents","尚无代理连接","연결된 에이전트가 없습니다"],
  "Известен": ["Registered","已注册","등록됨"],
  "Онлайн": ["Online","在线","온라인"],
  "Офлайн": ["Offline","离线","오프라인"],
  "Релизы и ветки исходного кода MysticEgo": ["MysticEgo releases and source branches","MysticEgo 版本与源代码分支","MysticEgo 릴리스 및 소스 브랜치"],
  "Автоматическое обслуживание": ["Automatic maintenance","自动维护","자동 유지보수"],
  "Вычислительный контур": ["Compute environment","计算环境","컴퓨팅 환경"],
  "Безопасность данных": ["Data protection","数据保护","데이터 보호"],
  "Просмотр диагностики": ["View diagnostics","查看诊断","진단 보기"],
  "ОБЗОР": ["OVERVIEW","概览","개요"],
  "Открыть": ["Open","打开","열기"],
  "Схема сети": ["Network map","网络图","네트워크 지도"],
  "Развернуть Global": ["Deploy Global","部署 Global","Global 배포"],
  "Организации Global": ["Global organizations","Global 组织","Global 조직"],
  "Участники": ["Members","成员","구성원"],
  "Площадки Local и зарегистрированные рабочие станции": ["Local sites and registered workstations", "Local 场地和已注册工作站", "Local 사이트와 등록된 워크스테이션"],
  "Площадки недоступны. Проверьте подключение Global к Orchestra и права на организацию.": ["Sites unavailable. Check the Global connection to Orchestra and your organization permissions.", "场地不可用。请检查 Global 与 Orchestra 的连接和您在组织中的权限。", "사이트를 열 수 없습니다. Global의 Orchestra 연결 및 조직 권한을 확인하세요."],
  "Загружаем площадки…": ["Loading sites…", "正在加载场地…", "사이트 불러오는 중…"],
  "У этой организации пока нет площадок.": ["This organization has no sites yet.", "此组织目前没有场地。", "아직 이 조직에 사이트가 없습니다."],
  "Свежий отчёт": ["Recent report", "近期报告", "최근 보고서"],
  "Нужна проверка": ["Needs review", "需要检查", "확인 필요"],
  "Отчёт устарел": ["Outdated report", "报告已过期", "오래된 보고서"],
  "Отключена": ["Disabled", "已停用", "비활성화"],
  "Статус неизвестен": ["Unknown status", "状态未知", "상태 알 수 없음"],
  "Без замечаний": ["No issues", "正常", "이상 없음"],
  "Устарели": ["Outdated", "已过期", "오래됨"],
  "Отключены": ["Disabled", "已停用", "비활성화"],
  "Последний отчёт Local": ["Last Local report", "上次 Local 报告", "마지막 Local 보고서"],
  "Agent без замечаний": ["Agents with no issues", "正常的 Agent", "이상 없는 Agent"],
  "Зарегистрировано Agent": ["Registered agents", "已注册的 Agent", "등록된 Agent"],
  "Сводка по Agent": ["Agent summary", "Agent 概览", "Agent 요약"],
  "Сводка по отчётам Agent недоступна.": ["Agent report summary unavailable.", "Agent 报告概览不可用。", "Agent 보고서 요약을 볼 수 없습니다."],
  "Поиск по названию площадки": ["Search by site name", "按场地名称搜索", "사이트 이름으로 검색"],
  "Требуют внимания": ["Needs attention", "需要关注", "주의 필요"],
  "По этим условиям площадок нет.": ["No sites match these filters.", "没有符合这些条件的场地。", "조건에 맞는 사이트가 없습니다."],
  "Снимок получен": ["Snapshot received", "收到快照", "스냅샷 수신"],
  "Инвентарь недоступен. Проверьте подключение и права владельца.": ["Inventory unavailable. Check your connection and owner permissions.", "无法获取清单。请检查连接和所有者权限。", "인벤토리를 볼 수 없습니다. 연결 및 소유자 권한을 확인하세요."],
  "Загружаем инвентарь…": ["Loading inventory…", "正在加载清单…", "인벤토리 불러오는 중…"],
  "Нет зарегистрированных станций.": ["No stations registered.", "暂无已注册的站点。", "등록된 스테이션이 없습니다."],
  "Поиск по имени станции": ["Search by station name", "按工作站名称搜索", "스테이션 이름으로 검색"],
  "Вид станций": ["Station view", "工作站视图", "스테이션 보기"],
  "Список": ["List", "列表", "목록"],
  "Зал": ["Hall", "大厅", "매장"],
  "Другая ОС": ["Other OS", "其他操作系统", "기타 OS"],
  "По этим условиям станций нет.": ["No stations match these filters.", "没有符合这些条件的工作站。", "조건에 맞는 스테이션이 없습니다."],
  "Станции Agent": ["Agent stations", "Agent 工作站", "Agent 스테이션"],
  "Логических процессоров": ["Logical processors", "逻辑处理器", "논리 프로세서"],
  "Нет данных об оборудовании": ["No hardware data", "暂无硬件数据", "하드웨어 정보 없음"],
  "Версия службы": ["Service version", "服务版本", "서비스 버전"],
  "Скрыть станции": ["Hide stations", "隐藏工作站", "스테이션 숨기기"],
  "Показать станции": ["Show stations", "显示工作站", "스테이션 보기"],
  "Площадки Local": ["Local sites","Local 场地","Local 사이트"],
  "Global в сети": ["Global online","在线 Global","온라인 Global"],
  "Обновление недоступно": ["Refresh unavailable","无法刷新","새로 고침 불가"],
  "Топология получена": ["Topology loaded","拓扑已加载","네트워크 구조 로드됨"],
  "Загрузка топологии…": ["Loading topology…","正在加载拓扑…","네트워크 구조 불러오는 중…"],
  "Топология недоступна": ["Topology unavailable","拓扑不可用","네트워크 구조를 사용할 수 없음"],
  "Загружаем топологию…": ["Loading topology…","正在加载拓扑…","네트워크 구조 불러오는 중…"],
  "Нет организаций": ["No organizations","暂无组织","조직 없음"],
  "Данные недоступны": ["Data unavailable","数据不可用","데이터 없음"],
  "Данные организаций недоступны": ["Organization data unavailable","组织数据不可用","조직 데이터 없음"],
  "Загружаем организации…": ["Loading organizations…","正在加载组织…","조직 불러오는 중…"],
  "Здесь появятся созданные Global": ["Created Global nodes will appear here","已创建的 Global 节点将显示在此处","생성된 Global 노드가 여기에 표시됩니다"],
  "Подготовить первую организацию": ["Set up your first organization","设置首个组织","첫 조직 설정"],
  "Название": ["Name","名称","이름"],
  "Состояние": ["Status","状态","상태"],
  "Люди": ["People","人员","인원"],
  "Нет доступных данных": ["No data available","暂无数据","사용 가능한 데이터 없음"],
  "Диаграмма появится после создания Global.": ["The chart appears after a Global node is created.","创建 Global 节点后将显示图表。","Global 노드를 생성하면 차트가 표시됩니다."],
  "Открыть схему сети": ["Open network map","打开网络图","네트워크 지도 열기"],
  "Показаны последние полученные данные; обновление не удалось.": ["Showing last received data; refresh failed.","显示上次获取的数据；刷新失败。","마지막으로 수신한 데이터를 표시합니다. 새로 고침에 실패했습니다."],
  "Отключён": ["Disabled","已禁用","비활성화"],
  "В сети": ["Online","在线","온라인"],
  "Нет связи": ["Offline","离线","오프라인"],
  "Нет отчёта": ["No report","暂无报告","보고서 없음"],
  "Быстрая команда": ["Quick command","快捷命令","빠른 명령"],
  "Выполнение на агенте": ["Run on agent","在代理上执行","에이전트에서 실행"],
  "Мои пресеты": ["My presets","我的预设","내 프리셋"],
  "Частые операции": ["Frequent actions","常用操作","자주 쓰는 작업"],
  "Тест связи": ["Connection test","连接测试","연결 테스트"],
  "HTTP, SignalR и скорость": ["HTTP, SignalR and speed","HTTP、SignalR 与速度","HTTP, SignalR 및 속도"],
  "Все агенты": ["All agents","所有代理","모든 에이전트"],
  "Проверяется": ["Checking","正在检查","확인 중"],
  "Готово": ["Ready","就绪","준비 완료"],
  "Восстановление": ["Recovering","正在恢复","복구 중"],
  "Требует внимания": ["Needs attention","需要关注","확인 필요"],
  "Заданная конфигурация": ["Configured externally","外部配置","외부 설정"],
  "Отключено": ["Disabled","已禁用","비활성화"],
  "Служба обслуживания Orchestra": ["Orchestra maintenance service","Orchestra 维护服务","Orchestra 유지보수 서비스"],
  "Распознавание речи": ["Speech recognition","语音识别","음성 인식"],
  "Служба PostgreSQL": ["PostgreSQL service","PostgreSQL 服务","PostgreSQL 서비스"],
  "Текущая база": ["Current database","当前数据库","현재 데이터베이스"],
  "Пока нет подтверждённого замера этого компонента.": ["No verified measurement for this component yet.","此组件暂无已确认的测量数据。","이 구성 요소의 확인된 측정값이 아직 없습니다."],
  "Проверено": ["Checked","已检查","확인 시간"],
  "Ожидание отчёта сервера": ["Waiting for server report","等待服务器报告","서버 보고서 대기 중"],
  "Разделы инфраструктуры": ["Infrastructure sections","基础设施分类","인프라 섹션"],
  "Локальные системные службы, Docker и механизм самостоятельного обслуживания.": ["Local system services, Docker and self-maintenance.","本地系统服务、Docker 与自动维护。","로컬 시스템 서비스, Docker 및 자동 유지보수."],
  "Вычислительные модели, LM Studio и локальное распознавание голосовых сообщений.": ["Compute models, LM Studio and local voice transcription.","计算模型、LM Studio 与本地语音转写。","연산 모델, LM Studio 및 로컬 음성 전사."],
  "Текущее хранилище, PostgreSQL и подготовка безопасной миграции.": ["Current storage, PostgreSQL and safe migration preparation.","当前存储、PostgreSQL 与安全迁移准备。","현재 저장소, PostgreSQL 및 안전한 마이그레이션 준비."],
  "Источники метрик, Prometheus и Grafana. Настройка сбора телеметрии отдельно от диагностики.": ["Metrics sources, Prometheus and Grafana. Configure telemetry collection separately from diagnostics.","指标来源、Prometheus 与 Grafana。遥测采集配置独立于诊断。","메트릭 소스, Prometheus 및 Grafana. 진단과 별도로 원격 측정 수집을 설정합니다."],
  "Установка Docker и Compose": ["Install Docker and Compose","安装 Docker 与 Compose","Docker 및 Compose 설치"],
  "Развёртывание и подключение моделей": ["Deploy and connect models","部署与连接模型","모델 배포 및 연결"],
  "Установка и подключение PostgreSQL": ["Install and connect PostgreSQL","安装与连接 PostgreSQL","PostgreSQL 설치 및 연결"],
  "Настройка сбора метрик": ["Configure metrics collection","配置指标采集","메트릭 수집 설정"],
  "Проверить": ["Check","检查","확인"],
  "Служба обслуживания передаёт данные": ["Maintenance service is reporting","维护服务正在报告","유지보수 서비스 보고 중"],
  "Служба требует внимания": ["Service needs attention","服务需要关注","서비스 확인 필요"],
  "Состояние службы обслуживания": ["Maintenance service status","维护服务状态","유지보수 서비스 상태"],
  "Скачать отчёт": ["Download report","下载报告","보고서 다운로드"],
  "Формат отчёта": ["Report format","报告格式","보고서 형식"],
  "Установлено": ["Installed","已安装","설치됨"],
  "Версии MysticEgo": ["MysticEgo versions","MysticEgo 版本","MysticEgo 버전"],
  "не указано": ["not specified","未指定","지정되지 않음"],
  "недоступен": ["unavailable","不可用","사용 불가"],
  "данные устарели": ["data is stale","数据已过期","오래된 데이터"],
  "предварительный": ["prerelease","预发布版","사전 릴리스"],
  "Скрыть уведомление": ["Dismiss notification","隐藏通知","알림 숨기기"],
  "Закрыть уведомления": ["Close notifications","关闭通知","알림 닫기"],
  "Новых уведомлений нет.": ["No new notifications.","没有新通知。","새 알림이 없습니다."],
  "Отметить прочитанным": ["Mark as read","标为已读","읽음으로 표시"],
  "непрочитанных": ["unread","条未读","개 읽지 않음"],
  "Браузер": ["Browser","浏览器","브라우저"],
  "Личное пространство для диалогов, действий и помощи с компьютером.": ["Your personal workspace for conversations, actions and computer assistance.","您的个人对话、操作与电脑助手空间。","대화, 작업, 컴퓨터 지원을 위한 개인 공간."],
  "Разделы ассистента": ["Assistant sections","助手分类","어시스턴트 섹션"],
  "Чат": ["Chat","聊天","채팅"],
  "Модели": ["Models","模型","모델"],
  "Характер": ["Persona","角色设定","캐릭터"],
  "Разработка": ["Development","开发","개발"],
  "Проверяем подключение…": ["Checking connection…","正在检查连接…","연결 확인 중…"],
  "Модель недоступна": ["Model unavailable","模型不可用","모델을 사용할 수 없음"],
  "Личный чат": ["Personal chat","个人聊天","개인 채팅"],
  "Рабочее пространство": ["Workspace","工作空间","작업 공간"],
  "Характер ассистента": ["Assistant persona","助手角色设定","어시스턴트 캐릭터"],
  "Настройте имя, стиль общения и голос.": ["Choose a name, conversation style and voice.","设置名称、交流风格与声音。","이름, 대화 스타일 및 음성을 설정하세요."],
  "Настроить": ["Configure","设置","설정"],
  "Голос": ["Voice","语音","음성"],
  "Включено": ["Enabled","已启用","활성화"],
  "Выключено": ["Disabled","已关闭","비활성화"],
  "Озвучивание ответов на вашем устройстве.": ["Spoken replies on your device.","在您的设备上朗读回复。","기기에서 답변을 음성으로 읽습니다."],
  "Модель, движения и рабочий стол.": ["Model, motions and desktop.","模型、动作与桌面。","모델, 동작 및 데스크톱."],
  "Создавайте и запускайте разрешённые сценарии.": ["Create and run approved workflows.","创建并运行已授权的工作流。","승인된 워크플로를 만들고 실행하세요."],
  "Управление моделями": ["Manage models","模型管理","모델 관리"],
  "Отчёт получен из каталога VPS.": ["Report received from the VPS directory.","已从 VPS 目录接收报告。","VPS 디렉터리에서 보고서를 받았습니다."],
  "Отчёт получен через локальный сокет.": ["Report received through the local socket.","已通过本地套接字接收报告。","로컬 소켓을 통해 보고서를 받았습니다."],
  "Этот VPS Orchestra.": ["This Orchestra VPS.","当前 Orchestra VPS。","현재 Orchestra VPS입니다."],
  "Этот VPS Orchestra": ["This Orchestra VPS","当前 Orchestra VPS","현재 Orchestra VPS"],
  "Docker и Compose готовы.": ["Docker and Compose are ready.","Docker 和 Compose 已就绪。","Docker와 Compose가 준비되었습니다."],
  "Автоматическое восстановление выполняется.": ["Automatic recovery is running.","正在自动恢复。","자동 복구 진행 중입니다."],
  "Сохранена текущая база приложения. Провайдер не меняется.": ["Existing application database preserved. Provider unchanged.","保留现有应用数据库，提供程序不变。","기존 앱 데이터베이스와 공급자를 유지합니다."],
  "Предварительная проверка": ["Preflight check","预检","사전 검사"],
  "Загрузка архива": ["Downloading archive","下载归档","아카이브 다운로드"],
  "Проверка архива": ["Verifying archive","验证归档","아카이브 검증"],
  "Подготовка файлов": ["Preparing files","准备文件","파일 준비"],
  "Переключение версии": ["Switching version","切换版本","버전 전환"],
  "Проверка работоспособности": ["Health check","健康检查","상태 검사"],
  "этапов завершено": ["stages completed","个阶段已完成","단계 완료"],
  "Выполненные этапы": ["Completed stages","已完成的阶段","완료된 단계"],
  "Выполняется, объём работы неизвестен": ["Running; total work unknown","执行中，工作总量未知","진행 중, 전체 작업량 알 수 없음"],
  "Точный процент пока недоступен": ["Exact percentage is unavailable","暂无法提供准确百分比","정확한 진행률을 알 수 없음"],
  "Ожидаем завершения установки на сервере.": ["Waiting for installation on the server.","等待服务器完成安装。","서버 설치 완료를 기다리는 중입니다."],
  "Ожидаем службу обновления.": ["Waiting for the update service.","等待更新服务。","업데이트 서비스 대기 중입니다."],
  "Загрузка и подготовка релиза": ["Downloading and preparing release","下载并准备版本","릴리스 다운로드 및 준비"],
  "Проверяем состояние обновления.": ["Checking update status.","正在检查更新状态。","업데이트 상태를 확인 중입니다."],
  "Отправляем подтверждение релиза…": ["Submitting release approval…","正在提交版本确认…","릴리스 승인 전송 중…"],
  "Запрос принят. Ожидаем службу обновления.": ["Request accepted. Waiting for update service.","请求已接受，等待更新服务。","요청 수락 완료. 업데이트 서비스 대기 중입니다."],
  "Версия подтверждена. Перезагружаем интерфейс.": ["Version verified. Reloading interface.","版本已验证，正在重新加载界面。","버전 확인 완료. 인터페이스를 다시 불러옵니다."],
  "Начато": ["Started","开始时间","시작"],
  "Проверка до 20 минут.": ["Checking for up to 20 minutes.","检查最长持续 20 分钟。","최대 20분간 확인합니다."],
  "Прекратить отслеживание (не отменяет установку)": ["Stop tracking (does not cancel installation)","停止跟踪（不会取消安装）","추적 중지(설치는 취소되지 않음)"],
  "Автотесты и самодиагностика": ["Self-tests and diagnostics","自动测试与自诊断","자동 테스트 및 자체 진단"],
  "Безопасные проверки работающих служб каждые 15 секунд. Не заменяют интеграционные тесты CI.": ["Safe checks of running services every 15 seconds. Not a substitute for CI integration tests.","每 15 秒安全检查运行中的服务，不替代 CI 集成测试。","15초마다 실행 중인 서비스를 안전하게 검사합니다. CI 통합 테스트를 대체하지 않습니다."],
  "Результаты": ["Results","结果","결과"],
  "Последний цикл": ["Last run","最近一轮","최근 실행"],
  "Ожидается первый цикл": ["Waiting for first run","等待首次运行","첫 실행 대기 중"],
  "Пройдено": ["Passed","通过","통과"],
  "Ошибка": ["Failed","失败","실패"],
  "Нет данных": ["No data","无数据","데이터 없음"],
  "Пропущено": ["Skipped","已跳过","건너뜀"],
  "История · до 240 циклов": ["History · up to 240 runs","历史 · 最多 240 轮","기록 · 최대 240회"],
  "Отчёт автотестов": ["Self-test report","自动测试报告","자동 테스트 보고서"],
  "Доступный релиз": ["Available release","可用版本","사용 가능한 릴리스"],
  "Отчёт updater": ["Updater report","更新服务报告","업데이트 서비스 보고서"],
  "Актуальный": ["Up to date","最新","최신"],
  "Устарел или отсутствует": ["Stale or missing","过期或缺失","오래되었거나 누락됨"],
  "Не подтверждён": ["Not confirmed","未确认","확인되지 않음"],
  "Нет новой версии": ["No new version","没有新版本","새 버전 없음"],
  "Канал обновления недоступен": ["Update channel unavailable","更新通道不可用","업데이트 채널 사용 불가"],
  "Проверка панели каждые 5 с": ["Panel refresh every 5 s","面板每 5 秒刷新","패널 5초마다 갱신"],
  "Связь с сервером прервана": ["Server connection interrupted","服务器连接中断","서버 연결 중단"],
  "Ожидаем данные сервера": ["Waiting for server data","等待服务器数据","서버 데이터 대기 중"],
  "Обновить данные": ["Refresh data","刷新数据","데이터 새로 고침"],
  "Обновление и восстановление": ["Update and recovery","更新与恢复","업데이트 및 복구"],
  "Обновить / восстановить": ["Update / recover","更新 / 恢复","업데이트 / 복구"],
  "Служба обновлений": ["Update service","更新服务","업데이트 서비스"],
  "Системные службы": ["System services","系统服务","시스템 서비스"],
  "Компоненты и зависимости": ["Components and dependencies","组件与依赖","구성 요소 및 종속성"],
  "Подтвердить установку": ["Confirm installation","确认安装","설치 확인"],
  "Установка выполняется": ["Installation in progress","正在安装","설치 진행 중"],
  "Ошибка установки": ["Installation failed","安装失败","설치 실패"],
  "Скачать APK": ["Download APK","下载 APK","APK 다운로드"],
  "Личный профиль и задания": ["Personal profile and quests","个人资料与任务","개인 프로필 및 퀘스트"],
  "Помощник и подключение устройств": ["Assistant and device connection","助手与设备连接","어시스턴트 및 기기 연결"],
  "Вход через существующий аккаунт": ["Sign in with existing account","使用现有账户登录","기존 계정으로 로그인"],
  "running": ["Running","执行中","진행 중","Выполняется"],
  "success": ["Completed","已完成","완료","Завершено"],
  "failed": ["Failed","失败","실패","Ошибка"],
  "interrupted": ["Interrupted","已中断","중단됨","Прервано"],
  "active": ["Active","运行中","활성","Активно"],
  "inactive": ["Inactive","未运行","비활성","Неактивно"],
  "repairing": ["Repairing","恢复中","복구 중","Восстановление"],
  "unavailable": ["Unavailable","不可用","사용 불가","Недоступно"],
  "unknown": ["Unknown","未知","알 수 없음","Неизвестно"],
  "Локальная доступность": ["Local availability","本地可用性","로컬 가용성"],
  "Доступ извне не проверен; штатная конфигурация — только loopback.": ["External access not verified; default configuration is loopback only.","未验证外部访问；默认仅监听回环地址。","외부 접속 미확인. 기본 설정은 루프백 전용입니다."],
  "Безопасный доступ к метрикам": ["Secure metrics access","安全访问监控指标","안전한 메트릭 접근"],
  "Подключитесь по SSH с перенаправлением портов. Не открывайте Prometheus и Grafana напрямую в интернет.": ["Connect over SSH with port forwarding. Do not expose Prometheus or Grafana directly to the internet.","通过 SSH 端口转发连接。不要将 Prometheus 或 Grafana 直接暴露在互联网。","SSH 포트 포워딩으로 연결하세요. Prometheus 또는 Grafana를 인터넷에 직접 노출하지 마세요."],
  "Замените USER@VPS на доверенный SSH-адрес. После подключения откройте локальные адреса на своём компьютере.": ["Replace USER@VPS with your trusted SSH address. After connecting, open the local addresses on your computer.","将 USER@VPS 替换为可信 SSH 地址，连接后在本机打开本地地址。","USER@VPS를 신뢰하는 SSH 주소로 바꾸고 연결 후 컴퓨터에서 로컬 주소를 여세요."],
  "Read-only database probe": ["Read-only database probe","只读数据库探测","읽기 전용 데이터베이스 검사","Проверка базы только для чтения"],
  "No configured measurement": ["No configured measurement","未配置测量","설정된 측정 없음","Замер не настроен"],
  "HTTP health observation": ["HTTP health observation","HTTP 健康观测","HTTP 상태 관측","Проверка HTTP"],
  "No maintenance report": ["No maintenance report","无维护报告","유지보수 보고서 없음","Нет отчёта обслуживания"],
  "Host maintenance observation": ["Host maintenance observation","主机维护观测","호스트 유지보수 관측","Проверка обслуживания VPS"],
  "Expected active unit": ["Expected active unit","预期运行的单元","활성 상태가 예상되는 유닛","Служба должна быть активна"],
  "Host resource sampler": ["Host resource sampler","主机资源采样","호스트 리소스 샘플러","Замер ресурсов VPS"],
  "Requires isolated CI or explicitly authorized staging test": ["Requires isolated CI or explicitly authorized staging test","需要隔离 CI 或明确授权的预发布测试","격리된 CI 또는 명시적으로 승인된 스테이징 테스트 필요","Требуется изолированный CI или разрешённый тестовый стенд"],
  "storage": ["Storage","存储","저장소","Хранилище"],
  "network": ["Network","网络","네트워크","Сеть"],
  "infrastructure": ["Infrastructure","基础设施","인프라","Инфраструктура"],
  "maintenance": ["Maintenance","维护","유지보수","Обслуживание"],
  "monitoring": ["Monitoring","监控","모니터링","Мониторинг"],
  "integration": ["Integration","集成","통합","Интеграция"],
  "Внешний доступ к метрикам": ["External metrics access","监控指标外部访问","메트릭 외부 접근"],
  "Внешний доступ настроен": ["External access configured","外部访问已配置","외부 접근 구성됨"],
  "Внешний доступ отключён": ["External access disabled","外部访问已关闭","외부 접근 비활성화"],
  "Caddy не запущен": ["Caddy is not running","Caddy 未运行","Caddy 실행 중 아님"],
  "Конфигурация Caddy не поддерживается": ["Caddy configuration unsupported","不支持当前 Caddy 配置","지원되지 않는 Caddy 구성"],
  "Состояние не подтверждено": ["Status unconfirmed","状态未确认","상태 미확인"],
  "Разрешённый IP": ["Allowed IP","允许的 IP","허용 IP"],
  "Базовый домен": ["Base domain","基础域名","기본 도메인"],
  "Разрешённый публичный IP клиента": ["Allowed public client IP","允许的客户端公网 IP","허용된 클라이언트 공인 IP"],
  "Пароль внешнего доступа": ["External access password","外部访问密码","외부 접근 비밀번호"],
  "Создать пароль": ["Generate password","生成密码","비밀번호 생성"],
  "Открыть внешний доступ": ["Enable external access","开启外部访问","외부 접근 활성화"],
  "Закрыть внешний доступ": ["Disable external access","关闭外部访问","외부 접근 비활성화"],
  "Настроить защищённый внешний доступ к метрикам?": ["Configure protected external metrics access?","配置受保护的监控指标外部访问？","보호된 메트릭 외부 접근을 설정하시겠습니까?"],
  "Отключить внешний доступ к метрикам?": ["Disable external metrics access?","关闭监控指标外部访问？","메트릭 외부 접근을 비활성화하시겠습니까?"],
  "Используйте два DNS-имени, направленные непосредственно на VPS. Порты 80 и 443 должны быть доступны. Порты 9090 и 3000 остаются локальными.": ["Point two DNS names directly to the VPS. Ports 80 and 443 must be reachable. Ports 9090 and 3000 stay local.","将两个 DNS 域名直接指向 VPS。80 和 443 端口须可访问，9090 和 3000 端口仍仅限本地。","DNS 이름 두 개를 VPS에 직접 연결하세요. 80 및 443 포트는 접근 가능해야 하며 9090 및 3000 포트는 로컬 전용입니다."],
  "Логин внешнего доступа — metrics. Сохраните пароль перед применением. Grafana дополнительно требует свой аккаунт. HTTPS и внешний доступ проверяются отдельно.": ["External login is metrics. Save the password before applying. Grafana also requires its own account. Verify HTTPS and external access separately.","外部登录名为 metrics。应用前保存密码。Grafana 还需要自己的账户。请单独验证 HTTPS 和外部访问。","외부 로그인 이름은 metrics입니다. 적용 전에 비밀번호를 저장하세요. Grafana 자체 계정도 필요합니다. HTTPS와 외부 접근은 별도로 확인하세요."],
  "Проверяем конфигурацию HTTPS.": ["Validating HTTPS configuration.","正在验证 HTTPS 配置。","HTTPS 구성을 검증하는 중입니다."],
  "Внешний доступ настроен. Проверьте DNS, HTTPS и доступ с разрешённого IP.": ["External access configured. Verify DNS, HTTPS and access from the allowed IP.","外部访问已配置。请验证 DNS、HTTPS 和允许的 IP 的访问。","외부 접근이 구성되었습니다. DNS, HTTPS 및 허용 IP에서 접근을 확인하세요."],
  "Внешний доступ отключён.": ["External access disabled.","外部访问已关闭。","외부 접근이 비활성화되었습니다."],
  "Внешний доступ уже отключён.": ["External access is already disabled.","外部访问已关闭。","외부 접근이 이미 비활성화되어 있습니다."],
  "Требуется стандартная конфигурация Caddy на VPS.": ["Standard Caddy configuration is required on the VPS.","VPS 需要标准 Caddy 配置。","VPS에 표준 Caddy 구성이 필요합니다."],
  "Укажите один публичный IP клиента.": ["Enter one public client IP.","请输入一个客户端公网 IP。","공인 클라이언트 IP 하나를 입력하세요."],
  "Укажите домен для внешнего доступа.": ["Enter a domain for external access.","请输入外部访问域名。","외부 접근 도메인을 입력하세요."],
  "Проверка по событию публикации": ["Release publication event checks","按发布事件检查","릴리스 게시 이벤트 검사"],
  "Webhook настроен. Доставка уведомлений проверяется в GitHub.": ["Webhook configured. Verify delivery in GitHub.","Webhook 已配置。请在 GitHub 中验证通知投递。","웹훅 구성 완료. GitHub에서 전달을 확인하세요."],
  "Webhook не настроен. Автоматическое получение уведомлений недоступно.": ["Webhook not configured. Automatic notifications are unavailable.","Webhook 未配置，无法自动接收通知。","웹훅 미구성. 자동 알림을 받을 수 없습니다."],
  "Последняя активность updater": ["Last updater activity","更新服务最近活动","업데이트 서비스 최근 활동"],
  "Проверить GitHub сейчас": ["Check GitHub now","立即检查 GitHub","지금 GitHub 확인"],
  "Последняя проверка GitHub": ["Last GitHub check","最近一次 GitHub 检查","최근 GitHub 확인"],
  "Проверка релизов поставлена в очередь.": ["Release check queued.","版本检查已排队。","릴리스 검사 대기열에 추가됨"],
  "Службы готовы. Ожидается уведомление о новом релизе.": ["Services ready. Waiting for a release notification.","服务已就绪，等待新版本通知。","서비스 준비 완료. 새 릴리스 알림 대기 중입니다."],
  "Лимит GitHub API исчерпан. Ожидается восстановление квоты.": ["GitHub API quota exhausted. Waiting for reset.","GitHub API 配额已用尽，等待重置。","GitHub API 할당량 소진. 재설정 대기 중입니다."],
  "Аккаунт разработчика GitHub": ["GitHub developer account","GitHub 开发者账号","GitHub 개발자 계정"],
  "Личный GitHub не заменяет серверный токен репозитория и не выдаёт права разработчика.": ["Your personal GitHub account does not replace the server repository token or grant developer privileges.","个人 GitHub 账号不会替代服务器仓库令牌，也不会授予开发者权限。","개인 GitHub 계정은 서버 저장소 토큰을 대체하거나 개발자 권한을 부여하지 않습니다."],
  "Подключён": ["Connected","已连接","연결됨"],
  "Не подключён": ["Not connected","未连接","연결되지 않음"],
  "Привязка доступна через защищённую веб-панель HTTPS.": ["Linking is available through the secure HTTPS web panel.","可通过安全的 HTTPS 网页面板绑定。","보안 HTTPS 웹 패널에서 연결할 수 있습니다."],
  "Не удалось получить состояние подключённых аккаунтов.": ["Could not retrieve linked account status.","无法获取已绑定账号状态。","연결된 계정 상태를 가져오지 못했습니다."],
  "Подключить": ["Connect","连接","연결"]
};
