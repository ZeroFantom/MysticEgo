# Telegram / VK: безопасный стенд MysticEgo

Относится к #118. Это инструкция для отдельного тестового экземпляра, не команда для изменения рабочего сервера, аккаунта Telegram или сообщества. Все переключатели по умолчанию выключены. Не передавать токены в чат, Git, URL диагностических логов или историю команд. Тестовые и рабочие секреты, учётки и БД не смешивать.

## Что есть в текущем коде, а не только в историческом плане

| Сценарий | Состояние и ограничение |
| --- | --- |
| OAuth Telegram / VK ID | Опциональный вход и связь существующей учётной записи через Auth. Это **не** бот и не подтверждение KYC. Отдельные OAuth приложения, callback и согласие. |
| Личная переписка с ботом | Подлинный private message, `/start`, `/help`, `/link <одноразовый код>`, `/status`; доказательство связывается с той же активной учёткой только после явного подтверждения в её профиле. Ответы — отдельно включаемая фиксированная операционная справка. |
| Telegram Mini App | Отдельный `/telegram-mini/` UI, узкая короткая сессия через проверку подписи initData, чтение состояния Soul и присутствия при отдельном разрешении. Нет обычного JWT, личных данных или обхода входа. |
| Игровые `/nearby`, `/friends` | Опциональный Auth → Orchestra lease worker и авторитетная read-only проекция (`WorldAuthority:DatabasePath`, или устаревший приватный feed). Код WorldSimulationHost существует и отдельно включается; непрерывный реальный игровой мир и доступ игроков не подтверждены этим тестом. `/talk` честно сообщает, что диалог не подключён. |
| Групповой RP | Отдельный разрешённый peer + список согласившихся участников, проверка членства и админства провайдером, отказ `/rp_off`, чувствительные действия только по подтверждению адресата. VK native callback, Telegram inline callback; одобренные медиа или текст. Не NPC, не игровая экономика и не автоматическое чтение чужой переписки. |

#203 (KYC) и #205 (`game.enter`) остаются отдельными незавершёнными задачами. Разрешение на социальную команду и членство в сообществе никогда не дают игровой допуск, доступ к NPC в другой области или роль администратора MysticEgo. История/отношения принадлежат каноническому игровому состоянию; диалог из двух мессенджеров с одной историей ещё не принят.

## Тестовый бот Telegram

1. В официальном @BotFather создать **отдельного** бота, не переиспользовать действующий токен. Проверить его точные username и numeric ID. В профиль/описание поставить «MysticEgo — тестовый бот», команды `start`, `help`, `status`; `/link` вводится только в личном чате с одноразовым кодом из UI. Не запрашивать пароль в боте. Оставить privacy mode включённым и запретить добавление в группы, пока групповая функция выключена.
2. Секреты сохранять на отдельном стенде в защищённом secret store, не вставлять значение в командную строку. Перед регистрацией webhook проверить `getMe` по защищённому операторскому каналу: numeric ID должен совпасть с конфигурацией. Не менять существующий webhook или удалять незавершённые updates у чужого/действующего бота.
3. Зарегистрировать webhook на точном одобренном HTTPS адресе стенда `/api/auth/messenger/webhook/telegram` c отдельным random `secret_token` и `allowed_updates=["message"]`. Для согласованного группового теста добавить только `callback_query`; не выдавать режим доступа ко всей истории. При таком дизайне произвольный `getUpdates` параллельно не используется. Приватный тест инициирует владелец, бот не рассылает сообщения сам.
4. Начать без `ReplyEnabled`; убедиться, что настоящее событие доставлено и не выдаёт аккаунт. Затем отдельно включить ответы и проверить собственное личное `/help`, `/status`, связывание и отвязку на синтетической учётке. Подлинный callback и обработка провайдером — отдельное подтверждение от локального теста.

Официальное руководство: [BotFather / команды / приватность](https://core.telegram.org/bots/features), [Bot API setWebhook](https://core.telegram.org/bots/api#setwebhook), [Mini App](https://core.telegram.org/bots/webapps). Mini App menu и OAuth-регистрация — отдельные изменения, не делать в первом тесте.

## Тестовое сообщество VK

1. Сначала подтвердить владельца/админа, точные название и numeric community ID. В одном согласованном тестовом сообществе включить сообщения сообщества и выделить ключ сообщества **только** с нужным доступом к сообщениям. Личный OAuth/access token не заменяет community key. Не запрашивать разрешения на стену, контакты, статистику или администрирование других групп без отдельной необходимости.
2. Управление сообществом → работа с API → Callback API: отдельный HTTPS `/api/auth/messenger/webhook/vk`, точная версия событий, `message_new`, собственный секрет. Строка подтверждения VK — отдельная от ключа доступа и webhook secret. Сервер возвращает её plain text только при совпадении secret и `group_id`; обычные допустимые события получают `ok`. `message_event` нужен только для отдельного согласованного native RP callback. Не включать стену/опросы/чтение посторонних сообщений.
3. Проверить себя в личных сообщениях сообщества: `/help`, `/status`, `/link <код>`. Не публиковать сообщения от человеческого аккаунта владельца, стену или массовые рассылки; исходящие действия только согласованным тестовым ботом в тестовый личный диалог. Подтвердить реальную версию API, тип ключа и схему ответа отдельно (исходящий код закрепляет `v=5.199`).

Официальный пример Callback API и Long Poll: [VKCOM/vk-php-sdk](https://github.com/VKCOM/vk-php-sdk#62-callback-api), [VK API schema](https://github.com/VKCOM/vk-api-schema). Callback API и Bots Long Poll не смешивать в одном экземпляре.

**Два сообщества:** `MessengerConfiguration.Read` сейчас содержит ровно один `Messenger:Vk:BotId` для стандартного webhook и одну пару секрет/токен; `group_id` другого сообщества отвергается. Несколько бесед одного настроенного сообщества могут быть отдельно указаны в `GroupRp:Groups`, но это не два разных community ID. Не копировать один ключ во второе сообщество и не снимать проверку `group_id`. Для начала одно сообщество — официальный приватный бот; второе остаётся информационной площадкой. Если оба должны взаимодействовать с MysticEgo, нужен отдельный reviewed multi-realm config/route (`provider + bot ID`, независимые токены/секреты/confirmation, явный выбор realm в профиле, изоляция receipt/reply/lease) и миграция без автослияния. Два независимых тестовых экземпляра допустимы только с изолированными БД и без обещания общего аккаунта. Не поднимать второй облачный сервер только ради этого пробного теста.

## Конфигурация ASP.NET Core

Имена ниже — переменные среды (`__` разделяет секции), не значения секретов. Сначала выставить ID/secret в защищённом хранилище, потом по одному разрешению; `Enabled=false`, `ReplyEnabled=false`, group, mini, world flags false на любом обычном инсталле.

| Auth | Назначение |
| --- | --- |
| `Messenger__Telegram__Enabled`, `__BotId`, `__WebhookSecret`, `__ReplyEnabled`, `__AccessToken` | Отдельные ingress и outbound-флаги, положительный bot ID, 16–256 URL-safe chars webhook secret, token prefix совпадает с bot ID. |
| `Messenger__Vk__Enabled`, `__BotId`, `__WebhookSecret`, `__Confirmation`, `__ReplyEnabled`, `__AccessToken` | Положительный community ID, конфигурация Callback API, отдельный ключ сообщества. |
| `ExternalIdentity__ManagementOrigin` | Точный HTTPS origin профиля, без произвольного redirect. `/api/auth/external/bot/{provider}/start`, `/candidate`, `/confirm` требуют живую сессию; start/confirm — пароль в профиле. |
| `Messenger__Telegram__MiniApp__Enabled`, `__Origin`, `__OrchestraIdentityId`, `__SoulReadEnabled` | Отдельная ограниченная Mini App, точный HTTPS origin + managed Orchestra device. Публичные `/api/auth/messenger/telegram/mini/exchange`, `status`, `logout`, header `X-Mystic-Mini-Session` только в памяти. |
| `Messenger__WorldTransport__Enabled`, `__OrchestraIdentityId`, `__DiscoveryReplyEnabled` | Внутренние `claim`, `validate`, `discovery-reply`, `complete` только для закреплённого живого Orchestra device identity; не доступны снаружи. |
| `Messenger__GroupRp__Enabled`, `__Groups__0__Provider`, `__BotId`, `__Peer`, `__Enabled`, `__Participants__0` | Отдельный allowlist группы и каждого согласившегося участника. Не равен доступу ко всем членам, обычные сообщения не относятся к игровому миру. |

Orchestra: `Messenger__DiscoveryWorker__Enabled`, существующий `Node:AuthUrl`/managed identity, `WorldAuthority__DatabasePath` (приватная абсолютная SQLite authority БД) либо разрешённый legacy `MiniApp__PresenceFeedPath`; `MiniApp__SoulReadEnabled`, `MiniApp__PresenceReadEnabled` отдельные флаги, точный `MiniApp__Origin`. `/api/mini/soul` и `/api/mini/presence` только через предназначенный Mini App scope. Внутренний Auth `/api/auth/messenger/internal/mini/resolve` не публиковать. Проверить фактическую конфигурацию имени `Node` в выбранном окружении перед запуском. Не включать WorldSimulationHost на живых данных для теста мессенджера.

OAuth Telegram/VK ID отдельно: `ExternalIdentity__Telegram` или `ExternalIdentity__Vk` секции `Enabled`, `LoginEnabled`, `ClientId`, `RedirectUri`, `LoginRedirectUri`, Telegram `ClientSecret`. Exact callback `/api/auth/external/{provider}/callback`, login gateway `/api/auth/browser/external/{provider}/callback`. Не принимать community token как OAuth secret, бот ID как OAuth subject, браузерный callback как доказательство KYC. Только после проверки зарегистрированного приложения и HTTPS браузера.

## Приёмка и откат

- Локальная Kestrel/SQLite проверка: `dotnet run --project tests/AuthSmoke/AuthSmoke.csproj -c Release -- --messenger-http`. Реальные controller routes, fake provider HTTP-handler, никаких внешних отправок. `dotnet run --project tests/AuthSmoke/AuthSmoke.csproj -c Release -- --messenger` дополнительно запускает связанные smoke-тесты. Подтверждение связи в HTTP-фикстуре проверяется через сервис Auth, не браузерный профиль. Остальные `AuthSmoke` включают подпись, replay, Mini App, RP согласие и отзыв, `CollectiveHttpSmoke` — доверенный world reader/bridge. Проверять отдельно настоящий ingress/egress, browser HTTPS/proxy, PostgreSQL конкуренцию, cleanup и staging.
- Обязательное условие перед публичным включением: proxy разрешает только точные публичные callback/webhook маршруты, блокирует `/api/auth/messenger/internal/*` и backend OAuth complete; скрывает raw bodies, OAuth query, capability headers и Telegram token-bearing URI в логах/trace. IP-based limiter недостаточен для нескольких нод; проверить per-bot quotas, actual HTTPS trust, shared protected Data Protection keys и retention. Убедиться, что периодически вызываются `MessengerIngress.PurgeExpired`, `MessengerWorldHandoff.Cleanup`, `TelegramMiniSessions.Cleanup`, `ChatRpRuntime.Cleanup` и `ChatRpConsentService.Cleanup`; наличие методов **не** доказывает, что они расписаны.
- Проверить на двух синтетических каналах: неверный secret/group/expired/replay не связывает аккаунт; верная доставка не выдаёт link без password-confirm, отвязка действует на очереди и новую отправку; один account, разные realms; смена игровой области и отзыв доступа не обходятся прошлым сообщением. Не выдавать `/talk`, rewards или NPC history за готовый результат.
- При проблеме сначала выключить `ReplyEnabled`, world/group/mini flags, затем ingress `Enabled`; только согласованным действием владельца изменить установленный webhook тестового бота/Callback API, не затрагивая рабочий. Не удалять аккаунты или игровое состояние, не ротировать чужие секреты и не сбрасывать очередь автоматически.
