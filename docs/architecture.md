# MysticEgo — целевая архитектура

> Согласованная концепция, не инвентаризация запущенных сервисов. Статус реализации проверяется по [карте исходников](project-map.md), CI и релизам. Не считать экспериментальные или планируемые компоненты доступными в production.

Дополнение к целевой архитектуре: [Avatar & Creator Ecosystem](avatar-creator-ecosystem.md) — VRoid Hub, генерация, лицензии, Runtime и стриминг. Контур World сохраняет авторитет над игровыми событиями.

Для управления сетью площадок см. [Global, площадки Local и личный Audit](organization-fleet.md). Там описаны интерфейс оператора, адаптация Server и Agent, принадлежность телефона и порядок приёмки.

## 1. Экосистема и границы доверия

```mermaid
flowchart TD
  Owner["Владелец аккаунта"] --> Mobile["MysticEgo Mobile · главный персональный узел"]
  Card["DarkCard · защищённый NFC-ключ восстановления"] --> Mobile
  Ring["DarkRing · делегированный NFC-ключ"] --> Mobile
  Owner --> Recovery["Ручное восстановление через почту разработчиков"]
  Recovery --> Auth
  Mobile <-->|"Подписанное подтверждение / HTTPS"| Auth["Auth · Identity · Device Registry"]
  Mobile <-->|"Личные сессии, VRM, MCP"| Gateway
  Web["Web / Telegram Mini App"] --> Gateway["Балансировщик / API gateway"]
  Gateway --> O1["Orchestra 1"]
  Gateway --> O2["Orchestra 2 · целевой active-active"]
  O1 --> Auth
  O2 --> Auth
  O1 --> State["Общее состояние · очередь · блокировки"]
  O2 --> State
  O1 --> Global["Global · организация"]
  O1 --> World["Ether and Chaos · авторитетная симуляция"]
  O1 --> Panel["Panel AI · серверный LM Studio"]
  O1 --> Voice["STT / TTS · отдельные службы"]
  O1 <-->|"Личная идентичность / синхронизация"| Audit
  subgraph CLUB["Физическая LAN клуба"]
    Local["Local · профиль площадки"]
    A1["Agent 1 · GUI / tray / API / MCP"]
    A2["Agent N · GUI / tray / API / MCP"]
    Local <-->|"Приглашения / команды / события"| A1
    Local <--> A2
    A1 --> LMA["Локальный LM Studio 1"]
    A2 --> LMB["Локальный LM Studio N"]
    A1 --> VA["VRM · Native Executor"]
    A2 --> VB["VRM · Native Executor"]
  end
  Global <-->|"Конфигурация и телеметрия"| Local
  Global -.->|"Только разрешённый доступ при отказе Local"| A1
  subgraph PERSONAL["Личный компьютер"]
    Audit["AuditDesktop / Api.AuditOrchestra"]
    Audit --> LMC["Локальный LM Studio"]
    Audit --> VC["VRM · MCP · Native Executor"]
  end
  Mobile -.->|"Подтверждение личной сессии"| A1
  Mobile -.->|"Управление своим устройством"| Audit
  Mobile --> VM["Мобильный VRM / ассистент"]
  World --> Workers["World AI · отдельные LM Studio workers"]
  World --> WorldDB["World / Soul DB"]
  Auth --> AuthDB["Auth DB"]
  Global --> GlobalDB["Global DB"]
  State --> OrDB["Orchestra DB"]
  Audit --> AuditData["Личные данные / синхронизация по разрешению"]
  CloudDesk["CloudDesk · независимый оператор"] --> Providers["API подключённых облачных провайдеров"]
  CloudDesk --> Gateway
  GitHub["GitHub · CI · подписанные релизы · Webhooks"] --> CloudDesk
  GitHub --> Gateway
  O1 -.-> Prom["Prometheus"]
  Global -.-> Prom
  World -.-> Prom
  Prom --> Grafana["Grafana"]
  Prom --> Capacity["Capacity · диагностика"]
```

Стрелки показывают логические связи, не обязательное физическое размещение или открытые порты. Orchestra координирует систему, но не является прокси для каждого локального действия. CloudDesk не должен быть обязательной зависимостью действующих узлов.

## 2. Компоненты и размещение

[Размещение и интерфейсы](design/desktop-windows.md) определяют границы клиентов. Orchestra и Global предоставляют облачные веб-панели. Local размещается на станции администратора в LAN клуба и использует веб-интерфейс. AgentDesktop, AuditDesktop и CloudDesk — настольные приложения с локальным интерфейсом. Установленные службы Agent и Audit предоставляют API. Мобильное приложение получает возможности в зависимости от выбранного подключения и проверенных полномочий.

| Контур | Компоненты | Граница |
| --- | --- | --- |
| Управление | Orchestra, Auth, реестр устройств, обновления, MCP, Development Workspace, Capacity | Облако, независимые роли; active-active — цель |
| Организация | Global, собственная БД | Облако организации, доступ через браузер |
| Клуб | Local, Agent на каждом ПК, локальные хранилища, SDK устройств | LAN клуба; облачная VPC только для имитации |
| Личный ПК | AuditDesktop, Api.AuditOrchestra, Native Executor, локальное состояние | Устройство владельца; не зависит от клуба |
| Телефон | Mobile, защищённый ключ, NFC/QR, VRM, ассистент, личные команды | Главный доверенный персональный узел |
| AI | Отдельные серверные LM Studio для Panel и World, STT, TTS; LM Studio каждого Agent/Audit | Изолированные контексты, локальные модели не являются общим пулом |
| Мир | Soul, World AI, симуляция, хроника, задания, NPC | Авторитетное состояние на сервере |
| Наблюдаемость | Prometheus, Grafana, Capacity, системные журналы, Macro/Micro | Раздельные узлы и ограниченный доступ к метрикам |
| Развёртывание | CloudDesk, API провайдеров, проверенные артефакты GitHub | Только зарегистрированные ресурсы; платные операции с подтверждением |

AgentDesktop работает на клубной станции с локальной службой API. Интерактивные действия требуют разрешённого пользовательского сеанса. AuditDesktop и Api.AuditOrchestra — части личного узла. Local получает профиль вручную или от Global, выдаёт приглашения Agent по LAN. Global может обращаться к Agent при отказе Local только через доступный аутентифицированный канал; нельзя ради fallback открывать станции в Интернет.

## 3. DarkIdentity: ключи и восстановление

Целевая модель: Mobile имеет высший приоритет в пределах полномочий владельца, но не повышает организационную роль. DarkCard и телефон — два основных независимых источника восстановления. DarkRing — повседневный делегированный ключ, не третий корневой способ восстановления без отдельного решения владельца проекта. Привязанные внешние аккаунты, пароль, почта, сессии Audit/Agent сами по себе не восстанавливают корневое доверие.

Каждый носитель имеет собственную пару ключей. Телефон хранит закрытый ключ в Android Keystore с аппаратной защитой, если доступна. DarkCard/DarkRing используют защищённый NFC-чип и challenge-response; не использовать UID, NDEF или копируемый секрет как доказательство личности. Считывание DarkCard означает проверку подписи и регистрацию нового ключа телефона, а не копирование закрытого ключа. NFC-вход в приложение и разблокировка ОС — разные функции; совместимость кольца Сбера и системного экрана блокировки не подтверждена. Проверить конкретное оборудование.

```mermaid
sequenceDiagram
  participant P as Новый телефон
  participant A as Auth
  participant C as DarkCard
  P->>A: Запрос восстановления / одноразовый challenge
  P->>C: NFC challenge, привязанный к операции
  C-->>P: Криптографическая подпись
  P->>A: Подпись и публичный ключ нового устройства
  A->>A: Проверить срок, назначение, отзыв, уникальность
  A-->>P: Ограниченное разрешение регистрации
  P->>A: Подтверждение владения новым ключом
  A->>A: Отозвать утраченные ключи и сессии, записать аудит
```

При утрате **обоих основных источников** единственный способ восстановления — обращение на официальную почту разработчиков с подтверждением личности. Никакого автоматического email reset, восстановления через соцсеть или обхода через поддержку. Почта — канал обращения, не ключ. Разработчик проверяет принадлежность аккаунта по утверждённой процедуре, уполномоченный оператор оформляет решение в защищённом журнале и выдаёт одноразовое ограниченное разрешение регистрации; старые утраченные ключи отзываются. Не отправлять документы, пароли или ключи в публичные Issues. Не хранить закрытые ключи на сервере и не позволять оператору скрытно входить от имени пользователя. Конкретная процедура доказательства личности, официальный адрес для восстановления и сроки хранения доказательств требуют утверждения. Для зрелой команды — разделение полномочий и двойное одобрение. Потеря ключа шифрования локальных данных может сделать их невосстановимыми; не обещать восстановление всех данных без отдельной схемы шифрования.

## 4. Presence, локальный AI и VRM

VRM — представление персонального ассистента на Mobile, Audit, Agent и в игровом контексте. Синхронизировать разрешённые модель, голос, настройки, память и историю с учётом согласия, изоляции и версии. На клубном ПК личность подключается временно, при выходе отзываются разрешения и удаляются локальные временные данные. Игровые характеристики определяются серверной симуляцией, а не VRM.

Каждый Agent и Audit имеет свой локальный LM Studio на устройстве. При совместном размещении на одном физическом ПК возможен один процесс inference с раздельными контекстами (цель, проверить изоляцию). Отказ LM Studio не останавливает управление станцией. Облачные модели Panel/World независимы; передача личных данных в облако только по политике и согласию. Mobile использует доступный локальный или доверенный удалённый inference по возможностям устройства, без обещания LM Studio для Android. STT и TTS — разные службы; локальный и серверный режимы, браузерный синтез не равен готовому TTS-микросервису. Голосовые сообщения — отдельный поток доставки/хранения.

## 5. Масштабирование и отказоустойчивость

Active-active Orchestra — целевая архитектура, а не текущая гарантия. До второй пишущей реплики нужны общая транзакционная очередь, состояние, файлы, SignalR backplane, миграции, fencing/lease и идемпотентные операции. Возможные технологии Redis и S3-совместимое хранилище — кандидаты, не текущий стек. Авторитетная симуляция одного мира может иметь одного координатора. AI предлагает события, сервер проверяет правила. При отказе Global Local сохраняет разрешённые локальные функции, при отказе Local — проверенный fallback Global/Agent, при отказе Auth — ограниченные по сроку действующие сессии; не отключать проверки доступа. При отказе одного Orchestra переключение только на готовую реплику. Отказ Grafana не останавливает Prometheus; отказ CloudDesk не останавливает сервисы.

## 6. Распределённые испытания и выпуск

CloudDesk: полные пресеты с отдельными VPS для Orchestra, Auth, каждой серверной БД, Global, Audit (эмуляция личного ПК), Prometheus, Grafana, Capacity, балансировщика, Panel/World LM Studio, STT/TTS; отдельная клубная VPC с Local и несколькими Agent, локальный LM Studio каждого Agent/Audit. Подбор по реальным возможностям зоны/тарифа и модели. Тестовые пользователи только внутри изолированного Auth. Mobile/NFC/VRM/Windows проверять также на физических устройствах; Linux VM не подтверждает аппаратный NFC, драйверы или tray.

Цена VPS, IP, VPC, балансировщика, трафика и округление отображаются до подтверждения; неизвестная цена запрещает заказ. TTL 15 минут с первого платного запроса, без скрытого продления; непрерывный сбор диагностики и независимый контроллер очистки, удаляющий только ресурсы данного запуска и сверяющий их отсутствие через API. При сбое провайдера — cleanup-pending, а не ложное complete. Собирать версии, метрики, логи с редактированием секретов, сетевые задержки, результаты функциональных тестов, расходы. Платный исполнитель не готов до проверок отказов и отдельно подтверждённого теста.

Релиз включает проверенные Windows/Linux артефакты и подписанный Android APK с SHA-256. Проверить CI, безопасность, визуальную регрессию, тесты API/MCP, совместимость обновлений. Не публиковать debug/unsigned APK, не менять старый релиз. Архитектурные цели не объявлять реализованными до проверок.

[Примеры сценариев](architecture-examples.md) · [Фактическая карта проекта](project-map.md) · [Разработка](development-roadmap.md) · [Репозиторий](https://github.com/ZeroFantom/MysticEgo)

## DarkIdentity implementation boundary (R3.2.47 foundation)

Auth has an internal durable candidate-key ledger and short-lived, account/session/realm-bound challenge storage. The P-256 ECDSA SHA-256 proof uses canonical DER SubjectPublicKeyInfo, SHA-256 fingerprint and a versioned, operation-specific payload; the challenge is consumed transactionally on successful registration. Revocation is recorded and does not imply session revocation: candidate keys have never issued sessions. The read-only authenticated status endpoint /api/auth/dark-identity exposes only the owner's candidate metadata, and reports isolated pilot enrollment availability separately from disabled sign-in, recovery and authority. No JWT/role change is introduced. Before enabling actual trust authority, define trusted bootstrap, attestation, device key lifecycle, step-up authorization, manual recovery procedure, audit/retention and cross-node revocation. Android provides a local diagnostic and isolated candidate enrollment, not an NFC reader or account credential. No automatic email reset.

### Isolated candidate enrollment pilot

Disabled by default. An isolated Auth administrator can configure DarkIdentity:CandidateEnrollmentEnabled, a deployment-specific Realm, exact HTTPS ManagementOrigin and explicit PilotAccounts UUIDs. Public endpoints begin/complete require live account session, current password and origin; only mobile candidates accepted. Revoke requires current password and trusted origin even after enrollment is disabled. No changes to roles, token issuance, sign-in or recovery. IP rate limit six attempts/minute; account-wide and distributed abuse controls, verified device attestation, trusted recovery review and operational testing remain required before authority can be enabled. Public keys cannot be reused across accounts. Android uses a persistent candidate alias per realm/account and explicit device credential confirmation. Manual transfer of public key, challenge and signature avoids importing account tokens into native code. The signing client validates the exact candidate protocol, account, realm, public-key fingerprint and expiry. The pilot is not DarkCard/DarkRing hardware support. Revocation is server-side; the phone has a separate explicit device-confirmed deletion action for its account/realm candidate alias. After revocation and deletion, create a new key and repeat enrollment. Deletion does not itself revoke the server record; automated rotation and trusted hardware lifecycle remain outstanding. No production configuration is changed.

### Mobile presence proof (pilot)

A registered, unrevoked mobile candidate bound to the current realm can sign a separate one-use presence challenge. Both stages require the pilot allowlist, active account session, configured HTTPS origin and current password. Domain separation `mysticego.darkidentity.presence.v1` prevents enrollment signatures from being accepted as presence proofs. Auth consumes the challenge once and rechecks the live key and session; the receipt is a diagnostic result with authorityGranted=false, not a token or capability. Legacy realm-unbound candidate rows remain visible/revocable but cannot sign presence tests; revoke, delete local alias and enroll a new key for the pilot. No change to production permissions, recovery or Mobile Authority. The challenge is transferred manually and expires after two minutes. Native UI has a separate sign-presence action. Hardware attestation and cross-node authorization remain future gates.

### Delivered presence pilot

A password-confirmed presence challenge can target an explicitly selected recent Mobile Agent of the same account. Durable challenge storage binds the target UUID and uses a separate delivery protocol. Existing Mobile Agent polling returns the request only for the target; native Android opens a non-exported confirmation screen, signs with the existing candidate key after device credential confirmation and returns the signature through the agent credential channel. Auth checks live session, pilot configuration, target and candidate revocation and one-time consumption. The originating web session polls the diagnostic result. No business operation or authorization grant is created. Foreground receiving must be enabled; no background push. Closing the web view or declining locally is not server cancellation; requests expire after two minutes. A recent heartbeat is not proof of device reachability. Manual presence remains separate.

### VRM: локальная доставка принятого состояния

Принятый снимок движения, эмоции и фазы теперь уведомляет уже открытый принимающий экран (chat/AR/spatial), а не только ожидает смену вкладки. Снимок ограничен 15 секундами, конкретным account scope и одноразовым потреблением; при уходе из области аккаунта ожидающий снимок очищается. Повторный перенос в чат инициирует новое воспроизведение даже при одинаковых параметрах. Это исправление клиентской доставки, не подтверждение физического рендеринга, не синхронизация истории и не расширение полномочий Mobile. Три теста inbox добавлены в Appearance CI; интеграционная проверка реальных сцен остаётся обязательной.

### VRM: квитанция первого кадра чата

При подтверждении переноса в обычный чат принимающая сессия получает ID запроса отдельно от снимка. После вызова renderer.render и совпадения движения клиент может один раз сообщить Auth о кадре. Auth проверяет живые сессии отправителя и получателя, владельца, целевую сессию, тип и состояние запроса, срок и разрешённый приём. renderReportedAt возвращается в списке запросов и device.status; повтор не меняет время. Это сообщение клиента, а не независимая проверка GPU/экрана, не подтверждение AR и не предоставление полномочий. При ошибке сети или закрытии сцены статус остаётся approved без квитанции. Очередь по-прежнему локальна процессу Auth; распределённая устойчивость требует отдельной работы.

### DarkIdentity: внутренний журнал ручной проверки личности

В Auth добавлена аддитивная таблица `dark_identity_recovery_reviews` для SQLite/PostgreSQL и внутренний `DarkIdentityRecoveryReviewLedger`. Он фиксирует только UUID внешнего обращения через официальную почту разработчиков, владельца, realm, SHA-256 отпечаток предлагаемого нового P-256 ключа, оператора и время. Intake допускает только явное сообщение о потере обоих корневых источников, активную сессию действующего `system.developer` из явно переданного allowlist, исключает самого владельца, повтор UUID обращения, существующий отпечаток и параллельное ожидающее дело того же аккаунта/realm. На ревизии модели срок 24 часа — консервативный локальный срок рассмотрения, не срок ответа поддержки. Решение `identity-reviewed`/`rejected` фиксируется однократно условным обновлением; просроченный pending отображается как expired. Это **запись решения оператора, а не криптографическая проверка личности**, не разрешение регистрации и не JWT. Не хранит письма, документы, пароли, подписи или закрытые ключи. Сервис не зарегистрирован в DI и не имеет HTTP/MCP-интерфейса. До включения необходимы утверждённый адрес и процедура проверки личности, свежая повторная аутентификация оператора, безопасный intake, ограничение abuse/retention и внешняя проверка аудита, подтверждение владения новым ключом отдельным протоколом, одноразовое узкое разрешение регистрации и атомарный отзыв утраченных доверенных ключей. Двойное одобрение не включено; требует решения о составе команды. Без этих этапов `recoveryEnabled=false`, автоматический email reset отсутствует. AuthSmoke покрывает изоляцию, истечение, повтор решения, отзыв роли и отсутствие изменения пароля, ключей и сессий; реальная миграция существующей БД и операторская приёмка ещё не выполнены.

#### Проверка совместимости журнала восстановления с PostgreSQL

Auth security дополнен отдельным CI-заданием recovery-postgres на одноразовой PostgreSQL 16. Режим AuthSmoke `--recovery-postgres` требует явно заданное соединение с выделенной пустой локальной тестовой БД, воспроизводит отсутствие новой таблицы, дважды применяет аддитивное обновление, проверяет сохранение записи через новый DbContext, параллельное принятие одного решения, изоляцию, истечение срока и отзыв сессии оператора. Проверяется отсутствие изменения ключей, пароля и количества сессий до теста отзыва. Это тест журнала, не реальная миграция рабочей БД, не испытание полноценного кластера и не восстановление доступа. Никакого подключения к production; контейнер создаётся и удаляется GitHub Actions.

### DarkIdentity: доказательство владения новым ключом после ручной проверки

Внутренний ledger дополнен отдельной таблицей `dark_identity_recovery_proofs` и протоколом `mysticego.darkidentity.recovery-proof.v1`. После зафиксированного решения identity-reviewed тот же действующий оператор может создать ровно один challenge с 256-битным nonce, сроком до двух минут и не позднее срока дела. Подпись связывает realm, аккаунт, дело, отпечаток нового ключа, оператора и его сессию, nonce и срок. Владелец подписывает вне сервера, оператор передаёт подпись. Условное потребление повторно проверяет живую сессию и роль, решение, аккаунт, realm и отсутствие зарегистрированного ключа; повтор не принимается. Истёкшая попытка требует нового ручного дела. Доказательство владения не является доказательством личности, аттестацией, правом регистрации, JWT или восстановлением. HTTP/MCP и DI по-прежнему отсутствуют. SQLite AuthSmoke и PostgreSQL CI дополнены проверками подписи и replay, PostgreSQL — параллельного потребления. Официальный почтовый канал, процедура идентификации, отдельное ограниченное разрешение регистрации и отзыв утраченных ключей остаются обязательными этапами.

## Функционально распределённые данные (R3.3)

Обязательное уточнение владельца: независимые доменные хранилища, размещаемые на разных серверах, устойчивые идентификаторы и криптографическое доверие, без общего доступа к чужим БД. Подробности и критерии: [Distributed data and trust](distributed-data-and-trust.md). Это целевая архитектура, не подтверждение реализации.

## Контур знаний, наблюдений и персонального контекста (целевой)

См. [Knowledge / Atlas / Observatory / Human Core](knowledge-atlas-human-observatory.md). Knowledge Gateway нормализует разрешённые внешние источники; Evidence Engine хранит происхождение и проверяемые утверждения; Knowledge Core обслуживает Atlas, Timeline, Library и Intelligence. Observatory/Lab производит воспроизводимые измерения. Human Core и Finance/Purchase Intelligence работают с локальным Personal Vault через отдельные grants. Публичный граф, корпоративные технические метрики, персональные данные и исследовательские агрегаты не смешиваются. REST/MCP используют общие доменные политики; облачный AI и обмен требуют отдельных разрешений. Это развитие распределённой архитектуры, не готовая реализация.

## Workspace, Device History и Recovery (целевой контур)

[Спецификация](workspace-device-history-recovery.md): локальный контур Agent/пользовательской оболочки и Mobile хранит версии раскладки и каталог приложений; диагностика владеет событиями устройств, томов и драйверов; отдельный привилегированный Recovery broker обслуживает поддерживаемые snapshots, backup и freeze. Audit отображает состояние владельцу, Orchestra — разрешённую техническую статистику управляемых узлов. Knowledge/Observatory получают только допустимые наблюдения. Изменения через scoped grants, preview/plan/apply, подтверждение и аудит; разрушительный restore/freeze не вызывается автоматически ИИ или общим удалённым MCP. Разделить личные данные, корпоративную телеметрию, backup и журнал безопасности.

## Club Profile Manager и переносимый Audit (целевой контур)

[Клубные сессии](club-session-profiles.md): Auth владеет постоянной идентичностью Audit; Local — клубным допуском и сессией; Agent и ограниченный локальный broker — сопоставлением с учётной записью ОС, изоляцией и жизненным циклом. Local Profile Store — опциональное хранилище только временных гостей с квотами; Audit Sync переносит явно разрешённые домены между одноразовым сеансом и доверенным личным хранилищем вне клуба. Обязательная очистка аккаунта и данных Audit после выхода; Local/Global не хранят их. Общая библиотека ПО и системный слой защищены от записи гостя. Freeze/Recovery отдельно, без обязательного отката ОС при logoff. События Observatory ограничены техническими метриками.

## Provisioning, Secure Transport и Peer Network (целевой контур)

[Спецификация](linux-provisioning-secure-peer-network.md): единый bootstrap по роли и ОС, Linux/Plasma, Agent → Local → Global, Audit → Auth/Orchestra без Local; control plane с текущими scoped grants отделён от data plane и опционального SSH. Orchestra координирует каталог, подписанный manifest издателя, Local/Global caches, разрешённые peers и origin fallback. Персональный E2EE обмен отдельно от общей раздачи; Audit на Agent не сохраняется после сессии и не кешируется клубными узлами.
