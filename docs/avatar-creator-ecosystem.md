# MysticEgo Avatar & Creator Ecosystem

> Целевая продуктовая и техническая спецификация · 30.11.2026 · не является заявлением о готовности функций.
> Связано с [архитектурой](architecture.md), [текущим VRM](avatar-creation.md), [внешней идентичностью](external-identity.md), [Ether and Chaos](spiritual-connection.md) и [дорожной картой](development-roadmap.md).

## 1. Видение и границы

Один аккаунт Audit, независимые Avatar (цифровой образ пользователя) и Ego (личный ИИ-компаньон), множество способов существования: ассистент, игра Ether and Chaos, виртуальный ведущий, соведущий и творческая студия. Для каждой роли отдельные CharacterId, внешность, голос, контроллер и права; внешний облик не заменяет идентичность аккаунта. Пользователь может прийти со своим VRM, связать VRoid Hub, улучшать разрешённую модель, использовать привычные программы и переносить персонажа между Web, AuditDesktop, Mobile, другими разрешёнными приложениями и игрой. Персонаж не обязан быть ИИ; человек, ИИ и игра имеют явно разграниченные полномочия. Внешний провайдер заменяем; правообладание остаётся у соответствующего правообладателя, не переходит автоматически MysticEgo.

Текущая основа по документации main: Studio VRM, AvatarStage, одиннадцать локальных процедурных VRMA-клипов, шаблон «Скаут», приблизительный липсинк по тексту/TTS, частичный desktop handoff. Платные генераторы не подключены согласно существующему описанию. Новый документ не меняет этот статус. Восьмиосевой профиль личности — интеграционная цель, точные оси берутся из существующей доменной модели после ревизии. Не подменять DarkIdentity или идентичность Soul внешним аккаунтом.

![Концепт студии и трансляции](design/avatar-creator/creator-flow.svg)

### Уточнение требований владельца от 28.12.2026

[Avatar + Ego: генерация по фото/описанию, три профиля качества и стоимости, подключение API в Orchestra, доступ через Audit и стриминг с ИИ-соведущим](avatar-ego-generation-requirements.md). Это расширение будущих требований Genesis, Provider Gateway, Creator Hub и Motion, не состояние реализации и не новый scope текущего Stable. Ведение по существующим задачам #42, #37, #43, #183, #373 и #378.

## 2. Логические модули

| Модуль | Ответственность |
| --- | --- |
| Genesis | Концепция, референсы, генерация и стандартизация персонажа |
| Motion | Каталог движений, поиск, синтез, ретаргетинг, смешивание |
| Persona | Характер, настроение, намерения, память в пределах согласия |
| Voice / Expression | Потоковая речь, viseme, мимика, эмоции |
| Wardrobe / Evolution | Слоты одежды, улучшения, версии, сравнение и откат |
| Presence / Stage | Переход между клиентами, сцены, контакты с предметами |
| Studio | Редактор персонажей, скелета, анимации, гардероба и сцен |
| Asset Vault / License Engine | Артефакты, происхождение, версии, права и ограничения |
| Provider Gateway | Выбор, проверка и замена облачных и локальных генераторов |
| Runtime | Локальное исполнение, трекинг, физика, смешивание |
| Connect / Avatar Import | Привязка сервисов и безопасный импорт |
| Creator Hub / Stream Bridge | Стриминговые сценарии, оверлеи и интеграции |
| Audience Engine | Ограниченные события и голосования аудитории |
| Creator SDK / Marketplace | Расширения, авторские ассеты и партнёрства; поздний этап |

Модули логические. Начать с модульного приложения C#/.NET 10 и существующих сервисов, а не создавать отдельный микросервис на каждое имя. GPU-процессы и обработка недоверенных файлов изолированы. Не дублировать Auth, Panel AI, World AI и существующую атрибутику.

```mermaid
flowchart TD
  Auth["Auth / DarkIdentity"] --> Connect
  Connect["Connect / лицензии"] --> Policy["Policy / подтверждение"]
  O["Orchestra / MCP / Persona"] --> Policy
  Policy --> Gateway["Provider Gateway / durable jobs"]
  Gateway --> Cloud["Облачные API"]
  Gateway --> GPU["GPU workers"]
  Cloud --> QA["Карантин / Blender / QA"]
  GPU --> QA
  QA --> Vault["Asset Vault / версии"]
  Vault --> Runtime["Runtime: тело / лицо / речь / IK"]
  Connect --> Linked["VRoid Hub: разрешённая загрузка на клиенте"]
  Linked --> Runtime
  Runtime --> Clients["Web / Desktop / Mobile / игра"]
  Runtime --> Bridge["Stream Bridge / OBS / VMC"]
  Events["Twitch / YouTube / чат"] --> Audience["Audience Engine / модерация"]
  Audience --> Policy
  Audience --> World["Авторитетный сервер Ether and Chaos"]
```

## 3. Провайдеры: портфель, а не монополия

Список кандидатов для пилотов. Наличие Studio не равно наличию API. Проверять актуальную версию, квоты, цены, регион, SLA, типы экспорта, права на коммерцию/производные и обработку персональных данных. Приоритет качество и совместимость, но расходы всегда в рамках явной политики владельца, без автоматического платного вызова только по ответу LLM.

| Операция | Основные кандидаты | Документация и оговорки |
| --- | --- | --- |
| Text/image/multiview-to-3D, сегментация, риг | Tripo | [API](https://developers.tripo3d.ai/); проверить VRM-совместимый скелет, не обещать готовый VRM |
| Модель, риг, ретаргет, text-to-motion | Meshy | [API](https://docs.meshy.ai/en/api); [Motion](https://docs.meshy.ai/en/api/text-to-motion); асинхронный клип, SSE прогресс не поток поз |
| Детализированная геометрия | Hyper3D Rodin | [API](https://docs.hyper3d.ai/); проверить кастомный скелет и топологию |
| Аниме-персонажи | Neural4D / AnimeArt | [API](https://www.neural4d.com/ru/api); VRM, AnimeArt и анимации через API требуют подтверждения |
| Свой GPU, 3D | Microsoft TRELLIS.2 | [Код](https://github.com/microsoft/TRELLIS.2); лицензия весов и ресурсы |
| Текст в движение, редактирование | DeepMotion SayMotion | [API](https://www.deepmotion.com/saymotion-api) |
| Видео в движение | DeepMotion Animate 3D / Move AI | [DeepMotion](https://www.deepmotion.com/animate-3d-api), [Move AI](https://developers.move.ai/docs/intro/) |
| Управляемые движения | NVIDIA Kimodo | [Исследование](https://research.nvidia.com/labs/sil/projects/kimodo/); отдельный GPU worker |
| Интерактивные движения | NVIDIA ARDY | [Исследование](https://research.nvidia.com/labs/sil/projects/ardy/); эксперимент, проверить доступность кода, весов, лицензию и задержку |
| Голос | ElevenLabs, локальный TTS/STT | [API](https://elevenlabs.io/docs/); согласие на голос, поток/таймкоды |
| Лицо | NVIDIA Audio2Face-3D, локальный viseme | [Документация](https://docs.nvidia.com/nim/digital-human/a2f-3d/latest/); карта blendshapes |
| Одежда | Blender, Marvelous Designer | [API MD](https://developer.marvelousdesigner.com/); не облачный генератор по умолчанию |
| Изображения/стикеры | GPT Image и сменные image providers | [API](https://developers.openai.com/api/docs/guides/tools-image-generation) |

Адаптер публикует возможности, ограничения по форматам, max concurrency, health, лицензии, регионы, версию API, цены и latency. Стратегии: Fastest, BestQuality, Consensus (сравнение, не механическое усреднение мешей), Specialized, LocalOnly, Hybrid, Manual. Для дорогого базового персонажа запуск нескольких кандидатов допустим в рамках согласованной сметы; для повторов — кэш и библиотека. Отбор не по рекламным рейтингам, а по реальным эталонным испытаниям.

## 4. Genesis, Evolution и Wardrobe

Character DNA: стабильный CharacterId, OwnerUserId/ACL, визуальный стиль, body/face/voice profile, версии внешности, hair/eyes/outfit/accessories, persona profile, motion style, humanoid rig map, face map, source/license, lineage. Soul/игровая идентичность хранится отдельно от заменяемой внешности. Голосовой профиль нельзя создавать из записи без прав и согласия.

Конвейер: концепция → согласованные многовидовые референсы → параллельная генерация → карантин и техническая проверка → сравнение → ретопология → UV/PBR/MToon → риг и skin weights → лицевые морфы → spring bones/коллизии → тесты поз → VRM/LOD → публикация. Для аниме предпочтительны собственные шаблоны тела/лица со стабильной топологией и морфами. Не считать авториг достаточным для качественного лица, волос или одежды.

Evolution: исходник неизменен; отдельно хранятся разрешённые производные и версии; сравнение до/после, восстановление. Уровни: runtime lighting/effects, оптимизация, материалы, текстуры, мимика, риг, физика, гардероб, визуальная эволюция. Слоты: Head, Hair, Face, UpperBody, LowerBody, FullBody, Hands, Feet, Back, Accessories, Effects. Подгонка по типу тела, перенос весов, collision checks, cloth/spring physics, тест движения; аксессуары используют sockets. Система не заменяет лицо и не изменяет идентичность без явного выбора.

Оценка кандидатов (начальные веса): сходство 25%, анимация 25%, геометрия 20%, текстуры 15%, лицо 10%, производительность 5%. Неправильные права, повреждённая геометрия, отсутствующий обязательный скелет, опасные файлы — блокирующие дефекты независимо от балла.

## 5. Runtime и Motion

| Режим | Реализация |
| --- | --- |
| Instant | Клипы, процедурная поза, моргание, дыхание, взгляд; без сети |
| Live Generation | Поток поз из своего прогретого GPU (ARDY — исследовательский кандидат); jitter buffer, интерполяция и fallback |
| Cinematic | Асинхронные клипы Meshy/DeepMotion/Kimodo/Move AI, QA и сохранение |

Рендер: Three.js / [three-vrm](https://pixiv.github.io/three-vrm/docs/modules.html) в Web/Electron, мобильный адаптер после теста. Скелет VRM 0.x/1.0 через нормализованный humanoid map; VRMA для клипов; FBX/BVH/GLB через проверенные импортеры. Слои: idle/дыхание, locomotion/root, руки/пальцы, эмоции, губы/челюсть, gaze, IK/контакты, физика волос и одежды. Для каждого слоя — маска костей, вес, приоритет, fade, interruptible и владелец канала. Human tracking имеет приоритет на выделенных ему каналах, аварийная остановка выше всех, игра владеет авторитетным root/коллизиями. LLM задаёт намерение, а не сырые кости или игровые привилегии. Контроллеры Human, AI, Hybrid, Game; переключение только с согласием, мгновенный takeover и возврат к idle.

Библиотека движений: категория, семантическое описание/embedding, эмоция, интенсивность, длительность, loop, body mask, root motion, стиль личности, skeleton mapping, источник/права, версия; поиск и адаптация до запуска платной генерации. Persona влияет на темп, жесты, взгляд и позу, а настроение/энергия/намерение изменяются отдельно. При переносе между устройствами сохранять фазу, состояние, clock/session sequence и audio/viseme timeline, исключая двойную озвучку.

Цели (не измерения): local reaction p95 ≤100 мс, 60 FPS Web/Desktop на эталонном ПК, 30–60 FPS Mobile в подходящем профиле, audio/viseme рассинхронизация ≤80 мс, стартовая библиотека 500+ лицензированных движений/вариаций после расширения. Отдельно измерять time-to-first-pose, jitter, time-to-first-audio, GPU VRAM, качество IK, P95 и стоимость успешно принятого артефакта. При сбое сети/генератора — idle и локальные клипы, не замороженная модель.

## 6. VRoid Hub и права

[Официальная документация](https://developer.vroid.com/en/), [API](https://developer.vroid.com/en/api/), [регистрация](https://hub.vroid.com/oauth/applications), [одобрение](https://developer.vroid.com/en/api/recognize.html). OAuth 2.0, список доступных моделей и лицензии загрузки; точный контракт и актуальная версия проверяются по официальной спецификации в момент разработки. Кандидаты методов: GET /api/account, GET /api/account/character_models, POST /api/download_licenses. Не предполагать поддержку PKCE или конкретных scopes без проверки.

| Тип | Хранение и использование |
| --- | --- |
| Linked Avatar | Ссылка на модель VRoid Hub; загрузка/кэш только разрешённым способом SDK/API на клиенте. Не копировать в Vault, не передавать на GPU или другой API, не экспортировать по умолчанию |
| Imported Avatar | Файл VRM, предоставленный владельцем/лицензиатом отдельно. Хранение, обработка и экспорт только в пределах подтверждённых прав |
| Native Avatar | Созданная MysticEgo модель; применяются права всех исходников, условия генератора и лицензия результата |

Доступ к модели через API не означает право на её изменение, коммерческий стриминг, обучение ИИ, использование от имени модели, распространение или передачу третьим лицам. Для серверного использования SDK/API, публичного редактора на базе VRoid Studio и иных спорных сценариев получить письменное подтверждение pixiv до реализации. Нельзя обходить SDK, кэш, отзыв лицензии или ограничения экспорта. Проверять VRM metadata 0.x/1.0, условия VRoid Hub и права автора; отсутствие явного разрешения трактуется как запрет операции. Подключённый аватар может использовать разрешённое runtime-оформление, но производные не создаются без разрешения. Нужны явные отдельно проверяемые действия View, StreamCommercial, Modify, Export, UploadToProvider, Redistribute, Train, VoiceUse.

```mermaid
sequenceDiagram
  actor U as Владелец
  participant A as Auth / Connect
  participant V as VRoid Hub
  participant R as Runtime
  U->>A: Привязать аккаунт (повторная аутентификация)
  A->>V: OAuth с одноразовым state
  V-->>A: Код / проверенный аккаунт
  A-->>U: Подтверждение связи
  U->>R: Выбрать модель
  R->>V: Лицензия и разрешённая загрузка
  V-->>R: Модель через допустимый механизм
  R->>R: Проверка прав и локальный рендер
  Note over R,A: Vault хранит ссылку/метаданные, не файл Linked Avatar
```

Connect опирается на существующие ExternalIdentityStore/ExternalLinkIntents и внешние OAuth flows после проверки исходников. UserId остаётся единственным аккаунтом, realm и subject определяются доверенным сервером. Одноразовый state, PKCE если поддержан, точный callback, CSRF, replay checks, шифрование токенов, минимальные scopes, подтверждение связи, конфликт без перезаписи, отзыв/отвязка и очистка разрешённого кэша. Не использовать внешнюю связь как корневое восстановление DarkIdentity. Удаление связи не уничтожает Soul, прогресс или собственные модели. Подготовить заявку pixiv на официальное приложение/каталог и отдельно согласовать серверные операции, редактор, экспорт и коммерческий стриминг.

## 7. Creator Hub, Stream Bridge и VTuber

Audit Web и AuditDesktop — общие пользовательские точки входа для игроков, зрителей и авторов. Каталог эфиров, профиль автора и разрешённые ассеты используют глобальный аккаунт официальной федерации, не отдельный аккаунт каждой студии. См. [Audit Federation](audit-federation.md).

Цель — дополнение привычного рабочего процесса, а не принудительная замена инструментов. Creator Hub: библиотека, подключённые сервисы, сцены, превью, управление трекингом, чат/события, разрешения, статистика, настройки модерации и публичной проекции. UI локализовать по стандартам MysticEgo: русский, английский, японский, корейский; новые строки через каталог переводов. Поддержать низкую задержку и уменьшение движения.

| Инструмент | Механизм-кандидат |
| --- | --- |
| OBS Studio | [obs-websocket](https://obsproject.com/kb/developer-guide), Browser Source, окно, виртуальная камера |
| Warudo | [SDK](https://docs.warudo.app/), C# plugins/VMC |
| VNyan / VSeeFace | VMC, OSC и документированные механизмы конкретной версии |
| VTube Studio / Live2D | [Plugin API](https://github.com/DenchiSoft/VTubeStudio), отдельный 2D runtime и проверка лицензии SDK |
| Stream Deck / Streamer.bot / Touch Portal | Плагины, локальные команды/события, проверка API |
| Tracking | MediaPipe, ARKit/iPhone, OpenSeeFace, VR-трекеры; согласие камеры/микрофона |
| Передача | [VMC](https://protocol.vmc.info/english), OSC; Spout Windows, NDI при лицензии; отдельные возможности платформ |

Локальная интеграция — не OAuth аккаунт; разрешения и секреты локального моста отделены. Прозрачный Browser Source с ограниченным краткоживущим session token, без доступа к Auth/админ API. Локальный bridge по loopback по умолчанию, allowlist команд, pairing, rate limit, запрет произвольного исполнения. OBS WebSocket требует пароль; не публиковать в Интернет. Для VMC проверять UDP источник и ограничивать доступ. Синхронизировать clocks, кости/оси, blendshapes и предотвращать циклическую ретрансляцию.

Creator Mode во всех клиентских приложениях: публичная проекция на сервере/локальном runtime вместо CSS-размытия. Не передавать токены, IP, хосты, почту, приватные чаты, секреты, системные логи, внутренние идентификаторы и административные панели в стриминговый источник. Отдельные окна, горячая клавиша blackout/panic, тест записи и уведомления, защита спойлеров, проверка лицензии музыки/ассетов. Экранный захват пользователя вне этой проекции не гарантирует отсутствие утечек.

## 8. Площадки, аудитория, игра

P0: [Twitch](https://dev.twitch.tv/docs/), [YouTube Live](https://developers.google.com/youtube/v3/live), Discord, VRoid Hub, OBS. Steam — связь игрового профиля по отдельным правилам. P1: Kick, CHZZK, SOOP. P2: Bilibili, TwitCasting, Niconico; до обязательств проверить доступные API, условия региона и одобрение. Twitch: OAuth, EventSub, чат, [Drops](https://dev.twitch.tv/docs/drops/); регистрация организации/игры и кампания требуют выполнения условий. YouTube: Live Streaming API и сообщения чата. Не обещать одобрение или автоматический рост аудитории.

Audience Engine нормализует событие (provider, eventId, creatorId, sessionId, eventType, timestamp, payload), проверяет подпись, повтор, время, разрешения, лимиты и модерацию. Очередь с idempotency, cooldown, квоты, аудит, preview/approve и отключение. Чат — недоверенные данные, не инструкция для Orchestra/MCP. Никогда не выдавать системные права, секреты или возможность исполнения команд за донат. Голосования: погода, временный спутник, эффект, дополнительное задание; пример порога 60%, настраиваемый владельцем. Не разрешать платное влияние на корневые законы, реинкарнацию, ярусы или глобальную историю мира. Масштабы: косметический свободно в allowlist, персональный по согласию, локальный через авторитетные правила World, региональный по событию, глобальный только системой мира. Проверять антифрод, fairness, cooldown и rollback событий; отдельное согласие участников многопользовательской зоны.

Drops: только косметика и коллекционные награды, пример 30 мин иконка, 1 ч стикер, 2 ч эмоция, 4 ч аксессуар, 6 ч одежда; это проектные варианты, не действующая кампания. Сервер проверяет entitlement, выдача один раз, повтор безопасен, журнал и сверка.

ИИ-соведущий: manual, assisted, cohost, autonomous; отдельный персонаж, разрешённые чат/телеметрия игры, голос и реакции. Human override, mute, модерация до публичного вывода, задержка/буфер, запрет административных MCP, фильтрация prompt injection, согласие на память о зрителях и удаление. Не хранить сырой чат/видео без необходимости; указать аудитории присутствие ИИ. Роли Creator, Verified Creator, Partner, Artist, Developer, Studio; критерии, ACL и отбор партнёров позже. Marketplace — только лицензированные модели, одежда, клипы, сцены, эффекты, стикеры и плагины; provenance, жалобы, отзыв, moderation, разделение платежей и прав.

## 9. API и C# контракты

Предлагаемые контракты, не существующие маршруты. Согласовать с проектной картой и реальными API перед кодом. IModelGenerationProvider, IRiggingProvider, IMotionGenerationProvider, IRealtimeMotionProvider, IAnimationRetargetingProvider, IAvatarEmotionController, ILipSyncProvider, IAvatarAssetStorage, IAvatarRuntime, IExternalIdentityProvider, IAssetLicensePolicy, IStreamBridge, IAudienceEventPolicy. Атрибуты AvatarProvider, ProviderCapability, RequiresGpu — кандидаты для расширения текущего ядра только после проверки. Декларативная регистрация не заменяет DI, авторизацию и изоляцию. .NET orchestration, Python Blender/GPU worker, TypeScript runtime. Границы: Contracts/Core, Genesis/Motion/Persona/Voice/Expression/Wardrobe/Presence/Stage, Storage/Validation, Providers, Runtime/Studio, MCP/SDK/Tests.

| Метод | Предложенный маршрут |
| --- | --- |
| POST / GET | /api/avatar/v1/characters ; /api/avatar/v1/characters/{id} |
| POST | /api/avatar/v1/characters/{id}/customize |
| POST | /api/avatar/v1/generation/models ; /motions ; /outfits |
| POST | /api/avatar/v1/runtime/sessions ; /actions |
| GET | /api/avatar/v1/jobs/{id} ; /providers ; /providers/health ; /assets/{id} |
| POST | /api/avatar/v1/jobs/{id}/cancel |
| POST | /api/connect/v1/{provider}/link ; /unlink |
| GET | /api/connect/v1/identities |
| POST | /api/creator/v1/sessions ; /events/{id}/approve |
| WS | /api/avatar/v1/runtime/stream |

REST OpenAPI для команд, SignalR для статусов, WebSocket бинарных поз/clock/sequence, gRPC для GPU, WebRTC для голосовых сессий при необходимости, проверяемые webhook для статусов. Асинхронный POST возвращает 202/jobId; Idempotency-Key и tenant scope; states queued, running, validating, ready, failed, cancelled, expired. Таймаут, повтор после сверки provider job, отмена best effort, счёт и аудит. Секреты в secret store, не в клиенте, URL или логах. Signed URLs кратковременные, ACL при скачивании. Внешние файлы проверять на размер, MIME, URI/SSRF, zip bomb, скрипты, malformed glTF, вредоносные расширения, лимиты вершин/текстур и зависимости. Blender sandbox без сетевого доступа по умолчанию.

MCP namespaces: avatar.character (create/customize/inspect/clone), avatar.motion (generate/play/blend/stop), avatar.emotion (set/inspect/transition), avatar.voice (speak/whisper/interrupt), avatar.wardrobe (equip/unequip/generate), avatar.scene (move/interact/inspect), avatar.memory (recall/search), avatar.provider (list/status/capabilities). Проверяемая команда avatar.perform: intent comfort_user, emotion empathy, intensity 0.65, gaze user, gesture gentle, voice soft/speed 0.9, allowInterrupt true. Все операции идут через application service и scoped permissions; платные/внешние передачи только по отдельной политике и подтверждению. LLM не исполняет произвольные действия ОС, не меняет авторитетное состояние мира и не получает токены.

## 10. Форматы, инфраструктура и наблюдаемость

VRM 1.0 основной, импорт 0.x с совместимостью; VRMA, glTF/GLB, FBX/BVH вход, KTX2, WAV/Opus, JSON manifest. [VRM спецификация](https://vrm.dev/en/). Кандидаты пакетов .mechar, .memotion, .meoutfit, .mepersona, .mescene, .mevoice — версионированные контейнеры открытых форматов; не разрабатывать собственный бинарный меш. SchemaVersion, SHA-256, provenance, версии провайдера/конвертеров, права, lineage, владелец, dependencies, LOD, подпись при публикации. Для Linked Avatar не включать файл. Лицензия результата не отменяет ограничений исходников.

Orchestra — Auth, координация, очередь, PostgreSQL; отдельный GPU pool для realtime и batch (квоты/приоритеты, warm workers); 48 ГБ VRAM — стартовая гипотеза для стенда, не гарантия вместимости всех моделей. Asset worker Blender/Python изолирован; S3-совместимый Vault с tenant ACL, versioning, backup, проверкой восстановления, сроками хранения и удалением. Метрики Prometheus/Grafana/Capacity: jobs, успех/ошибки, время очереди и генерации, стоимость принятого ассета, latency, FPS, GPU memory, rights denials, retries. CloudDesk развёртывает отдельные узлы только с подтверждением; действующие Local/Agent не зависят от GPU. Active-active: shared transactional queue, lease/fencing и outbox, не дублировать платные задачи.

## 11. Этапы и критерии приёмки

| Этап | Результат и gate |
| --- | --- |
| P0 Foundation | Контракты, реестр возможностей, права, jobs, Vault, mock providers; лицензии и threat model |
| P0 Connect | Заявка pixiv, OAuth sandbox, импорт VRM, раздельные linked/imported/native, отзыв доступа |
| P0 Runtime | 0.x/1.0, VRMA, mixer, IK, трекинг, VMC, fallback, тесты Windows/Linux/Android |
| P0 Creator Mode | OBS, публичная проекция, blackout, Twitch/YouTube sandbox, запись без секретов |
| P1 Genesis/Evolution | Пилоты Tripo/Meshy/Rodin/Neural4D, сравнение, риг, мимика, версии, одежда |
| P1 Voice/Motion | ElevenLabs, Audio2Face, DeepMotion, Move AI; ARDY/Kimodo/TRELLIS.2 отдельные эксперименты |
| P1 Persona/Hybrid | Личность, intent, MCP, ручной takeover, соведущий и модерация |
| P1 Audience/Studio | Правила мира, голосования, сравнение ассетов, таймлайн, Creator Hub |
| P2 Ecosystem | Creator SDK, локализации, Drops после одобрения, партнёрства/Marketplace |

Тестовая матрица: пять+ согласованных референсов (аниме, стилизованный гуманоид, разные волосы/одежда), одинаковые входы/версии, rig/face/physics golden poses, retarget walking/idle/sitting/hand, clipping и контакты, FPS/VRAM/latency, audio lip sync, законность коммерческого результата, фактические расходы. Sandbox tests OAuth replay/unlink/conflicts, webhook signature/replay, tenant isolation, malicious assets, idempotency/retry, provider outage, license deny, chat injection, panic stop, stream secret leak, World authority. Сборки .NET и frontend, AuthSmoke, avatar-motion tests, desktop Windows/Linux, Android Preview — перед выпуском каждого реализованного этапа. Документация не требует платных тестов для публикации, но ни один адаптер не активируется до проверки.

## 12. Открытые вопросы

- Письменное разрешение pixiv на конкретную архитектуру и полный текст действующих условий; точный перечень VRoid API и правила коммерции.
- Реальный API Neural4D/AnimeArt, риг и лицевые морфы всех генераторов, доступность ARDY, лицензии research weights и runtime latency.
- Выбор игрового runtime, отдельные правила импорта в Ether and Chaos, ограничения одежды и сетевого root motion.
- Проверка текущих интерфейсов C# ядра, реестра MCP и схемы идентичности перед изменением кода.
- Платные бенчмарки, лицензии ассетов и голоса, соглашения платформ, стратегия хранения и удаления. Данный документ не утверждает, что эти проверки уже пройдены.

Визуальные примеры: [путь автора](design/avatar-creator/creator-flow.svg), [матрица источников и прав](design/avatar-creator/license-flow.svg). Это иллюстрации проектируемой системы, не скриншоты реализованных приложений.
