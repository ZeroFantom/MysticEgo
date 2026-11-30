# Orchestra — подключение GitHub, Timeweb и независимых инфраструктур

Статус: экспериментальный инкремент. Не утверждает, что аккаунты реально связаны или production обновлён.

## Доступный в этом инкременте функционал

- Orchestra → Инфраструктура → Timeweb · баланс. GET /api/v1/orchestra/billing. Только аутентифицированный владелец с явно настроенным DevelopmentTeam:OwnerId, не device token. Отдельная учётная запись/токен чтения, не токен операций CapacityReserve. Получение account/finances и account/services/cost по фиксированному HTTPS API. Только whitelist полей; информация о карте/секреты не передаются. Кэш 60 секунд; устаревшие или неизвестные значения не заменяются нулями. Разбивка включает активные услуги, не только VPS, а период цены строки не предполагается. При неожиданной схеме разбивка недоступна. Включать только после проверки реального ответа API.
- GitHubPanel может использовать GitHub App installation credential: краткоживущий JWT с RS256, выпуск installation token с Contents: Read только для настроенного repository ID, автоматическое обновление до истечения. Нет ручного PAT для чтения метаданных релизов и веток через эту связь. Приватный ключ остаётся на сервере. Старый режим PAT сохранён для совместимости; при включённом App нет автоматического fallback на PAT. Существующий root updater, Development Workspace и CloudDesk gh имеют отдельные механизмы; этот инкремент их ещё не переключает.
- Личный GitHub OAuth в Auth уже существует как экспериментальная привязка разработчика. Он не является разрешением на установку релиза или управление чужими серверами.

## Настройка на своём Orchestra (не помещать значения секретов в Git)

1. Установить DevelopmentTeam__OwnerId равным подтверждённому UUID владельца именно этой установки, не имени login. Проверить Auth issuer/audience, доступ и восстановление. Не давать роль developer при обычной регистрации.
2. Timeweb Cloud: создать отдельный ограниченный токен, разрешить необходимые финансовые чтения, скрыть чувствительные данные, не отключать подтверждение удаления. Timeweb__Billing__Enabled=true, Timeweb__Billing__Token в защищённой конфигурации службы. Публичный сторонний OAuth authorization code flow для Cloud API не подтверждён; не собирать пароль Timeweb и не использовать CDN password grant. Токен настраивается один раз оператором, не хранится в клиенте. Сейчас это привязка серверной конфигурации к UUID владельца, не персональное хранилище нескольких аккаунтов Timeweb. Отзыв в Timeweb и отключение конфигурации обязательны при разрыве связи.
3. GitHub: зарегистрировать отдельный GitHub App с Contents Read, Metadata Read, установить только на выбранный репозиторий. PanelGitHub__App__Enabled=true, __Id (числовой App ID), __InstallationId, __RepositoryId (ID выбранного репозитория; текущий GitHubPanel обращается к ZeroFantom/MysticEgo), __PrivateKeyPath (абсолютный путь к PEM с минимальными правами). Перезапустить Orchestra после изменения конфигурации. App status показывает конфигурацию, не доказательство успешной авторизации. Проверить чтение веток и релизов и истечение токена.
4. Личную OAuth связь GitHub настраивать отдельно по external-identity.md. Не выдавать права владельца по GitHub login, email, installation ID или факту форка.

Официальные источники:
- https://timeweb.cloud/docs/account-management/token
- https://timeweb.cloud/tutorials/servers/kak-upravlyat-parkom-serverov-s-pomoshchyu-api
- https://github.com/timeweb-cloud/sdk-python/blob/main/docs/PaymentsApi.md
- https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app

## CloudDesk: доверие и изоляция

Скачивание публичного CloudDesk само по себе не выдаёт прав. В текущих исходниках CloudDesk использует локальные SSH ED25519 ключи, known_hosts с проверкой fingerprint, собственную авторизацию gh и Timeweb, а для управления Orchestra — отдельный вход. Ссылка на публичный сайт Orchestra и публичные релизы не секреты. Наличие в исходниках домена или репозитория не является авторизацией. Однако исходники не доказывают, что конкретный опубликованный установщик не содержит секретов либо что production ACL правильны.

Перед публичным выпуском: аудит чистого установщика в отдельной VM, проверка отсутствия конфигурации владельца, PEM, GH_TOKEN, Timeweb токена, SSH приватных ключей, паролей, Auth signing keys, БД, резервных копий. Новый оператор должен иметь независимый installation ID, Auth issuer/keyring, root credentials, домен, SSH key, хранилище, аккаунт облака. Не копировать идентификатор доверенного владельца в форк. Anonymous, обычный аккаунт, approved developer, device и внешний токен не получают инфраструктурные операции. Только собственный UUID владельца/явно делегированная роль на этом экземпляре; проверка на сервере, а не по скрытым кнопкам. Проверять cross-instance JWT и impersonation. Существующий fallback владельца по bootstrap login требуется мигрировать на явный UUID во всех инфраструктурных операциях. Не автоматически доверять IP/DNS/HTTPS discovery.

CloudDesk должен предлагать два режима: подключиться к своей установленной Orchestra (с подтверждённым ID/HTTPS/SSH) или создать независимую инфраструктуру. Для собственного форка: выбор owner/repo, защищённого release channel, доверенного signing key, isolated build/deploy pipeline, явное подтверждение смены источника. Сейчас часть путей обновлений и CloudDesk жёстко привязаны к ZeroFantom/MysticEgo; полноценная смена репозитория не реализована. Публичные upstream releases могут использоваться без fork для независимой установки; форк нужен для модификаций. Код PolyForm Noncommercial — коммерческое использование требует соблюдения лицензии и отдельного разрешения, если применимо.

## Федерация не равна HA

```mermaid
flowchart LR
  subgraph A["Инфраструктура A"]
  OA["Orchestra A"] --> DA["Auth / DB / Vault A"]
  CA["CloudDesk A"] --> OA
  end
  subgraph B["Инфраструктура B"]
  OB["Orchestra B"] --> DB["Auth / DB / Vault B"]
  CB["CloudDesk B"] --> OB
  end
  OA <-->|"mTLS + peer grants + audit"| OB
```

Оба владельца отдельно одобряют связь. Федеративный peer имеет отдельный instance ID, публичный ключ, сертификат, pinned issuer, протокол/версию, срок, набор scopes и политику отзыва. Согласование через одноразовое приглашение и независимую проверку отпечатка. Peer credentials не являются пользовательской сессией или инфраструктурным admin token. Default deny, ограничение направления/квот, namespace (issuer, subject), replay protection, подписанные сообщения, журнал, удаление связи и отзыв разрешений. Никогда не передавать root SSH, облачные/репозиторные ключи, пароль, refresh token, Auth signing key или произвольное право выполнять MCP. Раздельные trust domains.

| Режим | Что разрешается | Что не разрешается |
| --- | --- | --- |
| Identity federation | Явно согласованная межсерверная идентичность, минимальные public profile claims | Слияние паролей, доверие к внешней роли admin, автоматическое совпадение по email |
| Asset federation | Каталог и разрешённые VRM/VRMA, модели/анимации, checksums, provenance, ACL, лицензии | VRoid Hub linked assets, если передача запрещена; копирование всей библиотеки |
| Compute federation | Ограниченные задания инференса, согласие на данные, квоты и бюджет | Чужая консоль, secrets, произвольный код, безусловный расход |
| World federation | Ограниченные игровые события и переносы по авторитетным правилам | Перезапись глобального прогресса, общего мира или аккаунта без транзакции |
| HA cluster (один владелец) | Репликация, fencing, общая согласованная БД/очередь, балансировка и failover | Независимые писатели с несогласованным состоянием |

Независимый чужой fork по умолчанию считается недоверенным: код и администратор могут изменять ответы. Федерация не даёт гарантии отказоустойчивости. Для HA одного trust domain отдельный план из capacity-resilience.md, RPO/RTO и проверки failover, защита от split-brain. Обмен пользователями — федеративный вход/согласованная миграция, а не общая таблица паролей. Обмен ассетами только по правам License Engine. Данные и согласия отзывные; сохранять авторство, удаление, изоляцию и аудит.

## Следующие реализации

- OAuth GitHub App installation flow с проверенным связыванием установки и UUID владельца, авторизация и отзыв, отделение личного аккаунта от service identity.
- Персональное защищённое хранилище Timeweb connections с проверенным account identity, собственными scopes и отзывом; согласовать OAuth с Timeweb, если они предоставят официальный сторонний flow.
- Root updater: отдельный брокер короткоживущих credentials или безопасный публичный канал. Подпись релизов, pin repo ID/trusted signing key, не доверять одному SHA-256 из того же недоверенного источника. Не отдавать GitHub private key root через браузер. Workspace отдельные write scopes.
- CloudDesk: независимый источник релизов/установки, master credentials audit, fresh-machine тесты, cross-instance deny.
- Federation: peer registry, invite handshake, trust policy, asset catalog и capability-scoped gateways; затем HA отдельно.
- CI, тесты с fake HTTP, зарегистрированный GitHub App/Timeweb sandbox, проверка отзыва, Windows/Linux, реальные финансовые ответы, отдельный security review.

Никаких покупок, изменения реального баланса, настройки облачного аккаунта, выпуска OAuth credentials или подключения чужой инфраструктуры этот инкремент не выполняет.
