# Дорожная карта MysticEgo

Для текущей работы сначала откройте [план платформы](platform-readiness.md). В нём собраны зависимости и сценарии приёмки. Состояние исполнения и результаты конкретных испытаний ведутся в задачах ниже. Для тестовой установки пользуйтесь [инструкцией в README](../README.md#установка).

## Очерёдность работ

[Открытые задачи](https://github.com/ZeroFantom/MysticEgo/issues?q=is%3Aissue+is%3Aopen) · [Открытые запросы на слияние](https://github.com/ZeroFantom/MysticEgo/pulls?q=is%3Apr+is%3Aopen) · [Сервисы и зависимости](service-backlog.md)

Блокером стабильного выпуска остаётся полнота MCP. Сначала нужно доказать, что каждая роль видит и выполняет только разрешённые операции. Затем установить сервисы с чистой машины и восстановить их после сбоя. Для выпуска нужны оба результата. Аппаратные тесты можно вести параллельно.

**28 декабря 2026 года.** По решению владельца первый приоритет после обязательных проверок P0 — личная память ассистента Audit (P1). Сначала проверяем поиск по заметкам Obsidian и ответы локальной модели с указанием источников. Облачные эфиры остаются в P2. Изменения в рабочих ветках ещё не входят в стабильный выпуск.

## Задачи по направлениям

| Приоритет и направление | Что уже можно проверить | Следующий результат для приёмки | Задачи |
|---|---|---|---|
| P0 · Orchestra и Auth | Серверные контроллеры, четыре каталога Desktop, пилот диагностики ПК для владельца-разработчика | Инвентаризация маршрутов каждого хоста, проверка ролей, отзыва во время запроса, повторов и восстановления после разрыва на обоих транспортах | [#213](https://github.com/ZeroFantom/MysticEgo/issues/213) [#316](https://github.com/ZeroFantom/MysticEgo/issues/316) [#88](https://github.com/ZeroFantom/MysticEgo/issues/88) [#90](https://github.com/ZeroFantom/MysticEgo/issues/90) [#31](https://github.com/ZeroFantom/MysticEgo/issues/31) |
| P0 · Данные и доступность | Автономный перенос SQLite и журнала в отдельную PostgreSQL, диагностика нагрузки | Восстановить пару файлов и сверить записи. Прервать развёртывание после миграции, повторить запуск без потерь, измерить время простоя | [#318](https://github.com/ZeroFantom/MysticEgo/issues/318) [#65](https://github.com/ZeroFantom/MysticEgo/issues/65) [#47](https://github.com/ZeroFantom/MysticEgo/issues/47) [#28](https://github.com/ZeroFantom/MysticEgo/issues/28) [#89](https://github.com/ZeroFantom/MysticEgo/issues/89) |
| P1 · Память Audit | [Ядро в #334](https://github.com/ZeroFantom/MysticEgo/pull/334) и [окно AuditDesktop в #339](https://github.com/ZeroFantom/MysticEgo/pull/339). Поиск по заметкам и журнал решений включаются отдельно от обычного чата | На ноутбуке сравнить Nomic с поиском по словам, проверить отключение папки, а затем проверить журнал после перезапуска и смены аккаунта | [#363](https://github.com/ZeroFantom/MysticEgo/issues/363) [#364](https://github.com/ZeroFantom/MysticEgo/issues/364) [#365](https://github.com/ZeroFantom/MysticEgo/issues/365) [#366](https://github.com/ZeroFantom/MysticEgo/issues/366) [#367](https://github.com/ZeroFantom/MysticEgo/issues/367) [#368](https://github.com/ZeroFantom/MysticEgo/issues/368) |
| P1 · Обновления и CloudDesk | Установка, DNS, службы и пробные пакеты | Чистая установка с DNS и TLS, перезапуск, повтор после сбоя, подтверждённый откат на отдельном стенде. Сброс допустим только на одноразовой машине | [#39](https://github.com/ZeroFantom/MysticEgo/issues/39) [#41](https://github.com/ZeroFantom/MysticEgo/issues/41) [#93](https://github.com/ZeroFantom/MysticEgo/issues/93) [#94](https://github.com/ZeroFantom/MysticEgo/issues/94) [#100](https://github.com/ZeroFantom/MysticEgo/issues/100) [#104](https://github.com/ZeroFantom/MysticEgo/issues/104) [#352](https://github.com/ZeroFantom/MysticEgo/issues/352) [#278](https://github.com/ZeroFantom/MysticEgo/issues/278) |
| P1 · Global, Local и Agent | Веб-панели организации и администратора клуба, состояние управляемой станции в [PR 324](https://github.com/ZeroFantom/MysticEgo/pull/324) | Два клуба, потеря сети и восстановление состояния станции без дублей по SignalR и с принудительным Long Polling. Права организации ограничены своими Local и Agent. Личный Audit остаётся под контролем владельца | [#30](https://github.com/ZeroFantom/MysticEgo/issues/30) [#128](https://github.com/ZeroFantom/MysticEgo/issues/128) |
| P1 · Рабочее пространство разработчика | Интеграция GitHub и [очередь приёмки](https://github.com/ZeroFantom/MysticEgo/blob/coordination/state-v1/state.json) | Проверить отдельные права разработчиков, отсутствие дублей после переподключения и защиту истории очереди | [#48](https://github.com/ZeroFantom/MysticEgo/issues/48) [#91](https://github.com/ZeroFantom/MysticEgo/issues/91) [#326](https://github.com/ZeroFantom/MysticEgo/issues/326) [#336](https://github.com/ZeroFantom/MysticEgo/issues/336) |
| P2 · Диалоги, голос и действия Audit | Общая переписка, локальная модель, отдельные действия устройств, голос, прототип звонков | Подтвердить повторный вход, безопасную отмену звонка и фактический звук и видео. Для действия на ПК проверить пару одного владельца, локальное согласие и защиту от повтора. Текст чата не разрешает запуск | [#99](https://github.com/ZeroFantom/MysticEgo/issues/99) [#40](https://github.com/ZeroFantom/MysticEgo/issues/40) [#341](https://github.com/ZeroFantom/MysticEgo/issues/341) [#351](https://github.com/ZeroFantom/MysticEgo/issues/351) [#357](https://github.com/ZeroFantom/MysticEgo/issues/357) |
| P2 · VRM и студия | Отдельная фигура на рабочем столе, реакции на музыку, генерация и импорт движений | На Kubuntu и Windows проверить перетаскивание за модель, липсинк и разные движения. На телефоне различить положение на экране и привязку к реальной поверхности. Отдельно проверить лицензии и оплату | [#43](https://github.com/ZeroFantom/MysticEgo/issues/43) [#342](https://github.com/ZeroFantom/MysticEgo/issues/342) [#343](https://github.com/ZeroFantom/MysticEgo/issues/343) [#354](https://github.com/ZeroFantom/MysticEgo/issues/354) [#182](https://github.com/ZeroFantom/MysticEgo/issues/182) [#37](https://github.com/ZeroFantom/MysticEgo/issues/37) [#38](https://github.com/ZeroFantom/MysticEgo/issues/38) [#42](https://github.com/ZeroFantom/MysticEgo/issues/42) |
| P2 · Клиенты и публикация | Общие элементы интерфейса и публичные страницы | Повторный вход на том же языке, отсутствие перекрытий при изменении масштаба, проверка ссылок на устройствах | [#106](https://github.com/ZeroFantom/MysticEgo/issues/106) [#130](https://github.com/ZeroFantom/MysticEgo/issues/130) [#179](https://github.com/ZeroFantom/MysticEgo/issues/179) [#102](https://github.com/ZeroFantom/MysticEgo/issues/102) |
| До включения чувствительных функций · Личность и деньги | Пилоты входа и проверки аккаунта, пакеты услуг | Проверить восстановление второго фактора, дубли личности, возрастные ограничения и отзыв доступа. В песочнице Т-Банка проверить привязку карты, подтверждение суммы, однократное списание и однократное начисление пакета | [#203](https://github.com/ZeroFantom/MysticEgo/issues/203) [#204](https://github.com/ZeroFantom/MysticEgo/issues/204) [#206](https://github.com/ZeroFantom/MysticEgo/issues/206) [#207](https://github.com/ZeroFantom/MysticEgo/issues/207) [#208](https://github.com/ZeroFantom/MysticEgo/issues/208) [#210](https://github.com/ZeroFantom/MysticEgo/issues/210) [#181](https://github.com/ZeroFantom/MysticEgo/issues/181) [#32](https://github.com/ZeroFantom/MysticEgo/issues/32) [#386](https://github.com/ZeroFantom/MysticEgo/issues/386) |
| P2 · Эфиры и конференции | Каталог ссылок на трансляции, комнаты LiveKit, отдельный вывод в OBS | После базовых проверок провести эфир из OBS через облачный MediaMTX для двух зрителей в разных сетях. Проверить разрыв и возврат, истечение ссылки и отзыв доступа. Публикация ссылки сама по себе не подтверждает наличие эфира | [#180](https://github.com/ZeroFantom/MysticEgo/issues/180) [#183](https://github.com/ZeroFantom/MysticEgo/issues/183) [#327](https://github.com/ZeroFantom/MysticEgo/issues/327) [#373](https://github.com/ZeroFantom/MysticEgo/issues/373) [#374](https://github.com/ZeroFantom/MysticEgo/issues/374) [#375](https://github.com/ZeroFantom/MysticEgo/issues/375) |
| P2 · Запись и распространение эфиров | В плане после проверки собственного эфира | Проверить запись с согласия участников, создание клипа и независимую остановку публикации на каждой площадке. Отдельно испытать реакции VRM и ИИ-соведущего | [#376](https://github.com/ZeroFantom/MysticEgo/issues/376) [#377](https://github.com/ZeroFantom/MysticEgo/issues/377) [#378](https://github.com/ZeroFantom/MysticEgo/issues/378) |
| P2 · Хранилище, музыка и виджеты | В клиенте есть реакция на системный проигрыватель. Собственная медиатека запланирована | Пройти цепочку от публикации разрешённого трека до автономной копии и синхронной паузы на ПК и телефоне | [#323](https://github.com/ZeroFantom/MysticEgo/issues/323) [#321](https://github.com/ZeroFantom/MysticEgo/issues/321) [#331](https://github.com/ZeroFantom/MysticEgo/issues/331) [#371](https://github.com/ZeroFantom/MysticEgo/issues/371) [#379](https://github.com/ZeroFantom/MysticEgo/issues/379) [#380](https://github.com/ZeroFantom/MysticEgo/issues/380) |
| P2 · Spatial Rift | Запланирована временная комната по приглашению | Проверить вход по приглашению, истечение доступа и возврат в личное пространство | [#388](https://github.com/ZeroFantom/MysticEgo/issues/388) |
| P3 · Периферия и совместимость | Есть локальные проверки устройств. Сводная диагностика в плане | На тестовой станции повторить сбой мыши и сверить ограничения игры с требованиями поставщика | [#389](https://github.com/ZeroFantom/MysticEgo/issues/389) [#390](https://github.com/ZeroFantom/MysticEgo/issues/390) |
| Исследования · Браузеры, периферия, источники знаний, финансы и рост | Отдельные спецификации и гипотезы | Для каждого эксперимента указать версию, источник данных, согласие, проверяемый эффект и условие остановки | [#320](https://github.com/ZeroFantom/MysticEgo/issues/320) [#328](https://github.com/ZeroFantom/MysticEgo/issues/328) [#329](https://github.com/ZeroFantom/MysticEgo/issues/329) [#330](https://github.com/ZeroFantom/MysticEgo/issues/330) [#332](https://github.com/ZeroFantom/MysticEgo/issues/332) |
| После приёмки платформы · Ether and Chaos | Модули прогресса и событий, сценарии разломов и NPC | Два игрока, перезапуск, однократная награда, подтверждённая привязка учётной записи | [#317](https://github.com/ZeroFantom/MysticEgo/issues/317) [#184](https://github.com/ZeroFantom/MysticEgo/issues/184) [#205](https://github.com/ZeroFantom/MysticEgo/issues/205) [#118](https://github.com/ZeroFantom/MysticEgo/issues/118) |

### Память Audit и Obsidian

1. **Поиск по тексту и ответ со ссылками.** [Проверка на Kubuntu](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-8150162009) на сборке `82021020` прошла с защищённой LM Studio и Qwen3. Владелец видит цитаты до отправки. Для ответа используются до трёх фрагментов.
2. **Поиск по смыслу.** В [пилоте `4487d0ef`](https://github.com/ZeroFantom/MysticEgo/blob/4487d0ef594942f5110fc89896c899604a8e1613/docs/audit-knowledge.md) пользователь отдельно подтверждает сравнение вопроса с показанными фрагментами, максимум 32. В [контрольном прогоне](https://github.com/ZeroFantom/MysticEgo/issues/367#issuecomment-8150644966) MiniLM нашла нужные сведения в восьми вопросах из девяти, поиск по словам — в шести. Это маленький вымышленный набор. [На ноутбуке](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-8150804102) нужно отдельно проверить Nomic, изменение заметок, повторные копии, расходящиеся даты и работу при недоступной модели.
3. **Сохранение решений.** В [пилоте `2d188542`](https://github.com/ZeroFantom/MysticEgo/issues/368#issuecomment-8151804414) владелец выбирает реплику, редактирует черновик и подтверждает срок. Запись хранится на этом ПК. Для [приёмки на Kubuntu](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-8151835218) проверяем KWallet6, повторный вход, версию после правки и удаление вместе с историей. В Android журнала пока нет.
4. **Доступ к памяти.** Для передачи через REST/MCP действуют критерии [#369](https://github.com/ZeroFantom/MysticEgo/issues/369). Выбор облачной модели [#370](https://github.com/ZeroFantom/MysticEgo/issues/370) и синхронизация [#372](https://github.com/ZeroFantom/MysticEgo/issues/372) требуют отдельных разрешений.

### Фактические испытания и границы результата

- [Обмен между AuditDesktop и Android 12](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-8151541420) прошёл на изолированной Orchestra через USB. После обрыва чтение восстановилось за две секунды без повтора отправки. Ответ был задан заранее. Проверка внешнего адреса остановлена из-за несовпадения имени в сертификате.
- В [отчёте с ноутбука и телефона](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-7806314691) зафиксированы проверка общей переписки и отдельный замер Qwen3 на стенде. Малый прогон не определяет предельную нагрузку. Просьба в чате открыть калькулятор не привела к подтверждённому запуску.
- В [дополнении по звонкам и моделям](https://github.com/ZeroFantom/MysticEgo/issues/326#issuecomment-7806684862) прошёл обмен сигналами двух контактов. Остались проверка воспроизведения звука, подключения камеры и отказа при некорректном ответе модели. Звонки по умолчанию выключены.
- [Сборка AuditDesktop](https://github.com/ZeroFantom/MysticEgo/pull/358) проверяется отдельно от веб-панелей. Успешная сборка установщика не подтверждает работу поверх окон Plasma или Windows.

## Инженерные требования

Контроллеры API и MCP используют общие прикладные сервисы. Доменные правила и хранилища отделены интерфейсами. XML-комментарии описывают поведение и границы доверия. Для операций обязательны проверка личности и области полномочий, ограниченный тайм-аут, отмена и журнал изменений. Решения об оптимизации опираются на измерения. Целевые среды нативной автоматизации исторической итерации — Windows и Linux X11. Платные ресурсы провайдера выделяются по решению владельца.

Выпуск требует сборки .NET и веб-клиента, проверок базовых сценариев и интеграций, испытаний Desktop на Windows/X11, миграции и возврата БД, изоляции доступа и измерений под нагрузкой на стенде. У каждой проверки должны быть версия и среда. Включайте в выпуск независимо проверенные изменения.

## Исторический срез на 27 ноября 2026 года

| Направление | На тот момент | Проверка или следующая работа |
| --- | --- | --- |
| Обновления Desktop | Объединены #86 и #87 | Выпустить пакеты, проверить установленное приложение и перезапуск на Windows и Linux. |
| Восстановление Orchestra | Объединён #85 | Испытать на VPS с копиями и совместимыми схемами БД. |
| Навигация через MCP | В #71 прошли 11 из 11 процессов CI | Проверить взаимодействие и права на устройствах. |
| Реквизиты Auth | #73 прошёл CI | Проверка скомпрометированных паролей, MFA, ключи доступа и ротация ключей. |
| Защита трафика | #74 прошёл CI | WAF и L3/L4 провайдера, общие лимиты кластера, допуск сообщений хаба. |
| Браузерные сеансы | В #75 прошли 11 из 11 процессов CI | HTTPS с cookie, CSP/XSS, повторы в семействе сеансов, интеграционные тесты. |
| Нагрузка и резервы | #75, 11 из 11 проверок | Замеры GPU/VRAM, токенов в секунду и задержки, реестр моделей по узлам, сохранение истории и фактические расходы. |
| Резерв Timeweb | #75 добавил запуск подготовленного резерва | Учёт бюджета, выделение VPS, проверка готовности и переключение с изоляцией прежнего узла. |
| Отказоустойчивость Orchestra | Проектирование | Общие транзакционные реестры, очереди, репликация, SignalR, изоляция прежнего ведущего, балансировщик, проверка переключения. |
| Независимый анализатор | Объединён #75 | Независимые метрики основного узла, история, стоимость сбора и отдельный домен отказа. |
| Управление интерфейсом через MCP | Эксперимент в #72 | Windows/X11, нативные разрешения, изоляция указателя и фокуса. |
| Настройки KDE Plasma и Windows | Эксперимент в #72 | Проверить нативные операции, настройки каждой панели и управление рабочим столом. |
| VRM, речь и генерация | #72 прошёл CI | Проверить переход между клиентами, анимацию, артикуляцию и провайдеров генерации. |
| Языки и шрифты | Частичное покрытие в #72 | Английский по умолчанию, китайский, корейский и русский, лицензии шрифтов и все приложения Desktop. |
| Разрешения аккаунта | Эксперимент в #72 | Версии согласий, разрешение на устройстве для нативных операций, отзыв для подключений и прежних токенов. |
| Студия, разработчик и лицензия | Публичные страницы и документы в main | Проверить принятие действующей редакции и переводы. |
| Профиль и чат | Описаны в основной документации | Испытать голос, расшифровку, правки, ответы, пересылку и состояние профиля между клиентами. |
| Рабочее пространство разработки | В #76 и #77 добавлены выбор категории и сверка владельца | Проверить GitHub на стенде, уведомления, учётные записи разработчиков и распределённые блокировки. |

В объединённом [PR #72](https://github.com/ZeroFantom/MysticEgo/pull/72) прошли 14 из 14 процессов CI и 264 из 264 браузерных проверок. Изменения интерфейса сохраняли локальные настройки аккаунта при частичном ответе Auth. Браузерные проверки использовали имитацию сохранённых предпочтений. Физические устройства и рабочая среда требуют отдельных испытаний.

## Последующие проверки R3.2.41 и R3.2.42

- [x] [#92](https://github.com/ZeroFantom/MysticEgo/issues/92) — задача локализации и синхронизации оформления закрыта как выполненная. Проверка на устройствах продолжается в #106 и #130.
- [ ] #102 — внешняя HTTPS-карточка Telegram/VK после установки, включая `/share` и встроенный Audit.
- [ ] #94 и #40 — фактическая расшифровка речи и диагностика отказа LM Studio.
- [ ] #99 — персональный ассистент, виджеты и сценарии.
- [ ] #100 — полный сброс на одноразовом VPS.
- [ ] #104 — реальное SSH-подключение, обновление и запуск Desktop на Windows и Linux.
- [ ] #106 — переключение языка и MCP с подтверждением на реальном устройстве.

## План знаний, наблюдений и персонального контекста (2026-12-04)

[Полный план Knowledge / Atlas / Observatory / Human Core](knowledge-atlas-human-observatory.md) описывает границы этапов. Задачи ниже охватывают первые сценарии каждого этапа. К P1 относятся задачи [памяти Audit](https://github.com/ZeroFantom/MysticEgo/issues/363). Atlas, Observatory, Human Core, игровая аналитика и личные финансы остаются в P3. Критерии приёмки ядра и безопасности сохраняются.

- [ ] K0 — доменные контракты, реестр источников, UX обычного человека, приватность и модель угроз. [#369](https://github.com/ZeroFantom/MysticEgo/issues/369)
- [ ] K1 — независимое ядро знаний, Obsidian-совместимый импорт, доказательства, открытые API, REST/MCP. [#365](https://github.com/ZeroFantom/MysticEgo/issues/365) [#364](https://github.com/ZeroFantom/MysticEgo/issues/364) [#366](https://github.com/ZeroFantom/MysticEgo/issues/366) [#367](https://github.com/ZeroFantom/MysticEgo/issues/367) [#369](https://github.com/ZeroFantom/MysticEgo/issues/369)
- [ ] K2 — Atlas, хронология, спутники, офлайн-библиотеки, локальный AI. [#365](https://github.com/ZeroFantom/MysticEgo/issues/365) [#367](https://github.com/ZeroFantom/MysticEgo/issues/367) [#381](https://github.com/ZeroFantom/MysticEgo/issues/381)
- [ ] K3 — Observatory/Lab, сети, компоненты, длительные измерения, игры и разработка. [#382](https://github.com/ZeroFantom/MysticEgo/issues/382) [#387](https://github.com/ZeroFantom/MysticEgo/issues/387)
- [ ] K4 — добровольная персональная активность, Input, Vision/Gaze, Voice, Bio/Neuro, Social (Telegram/VK), Taste (Pinterest), будильники и мобильное использование. [#383](https://github.com/ZeroFantom/MysticEgo/issues/383)
- [ ] K5 — Finance/Purchase Intelligence: собственные выписки, чеки, категории, бюджет и осторожный анализ покупательских привычек. [#385](https://github.com/ZeroFantom/MysticEgo/issues/385)
- [ ] K6 — персональный контекст, разрешённый AI, офлайн-синхронизация, безопасная коллективная статистика. [#368](https://github.com/ZeroFantom/MysticEgo/issues/368) [#370](https://github.com/ZeroFantom/MysticEgo/issues/370) [#372](https://github.com/ZeroFantom/MysticEgo/issues/372)

Приёмка каждого этапа включает проверку лицензий, полномочий, отзыв/удаление, происхождение данных, неопределённость, изоляцию и UX на реальных устройствах. Не выводить фактическое употребление товара из платежа продавцу.

## Рабочее пространство, история устройств и восстановление

[Спецификация и приёмка W0–W5](workspace-device-history-recovery.md). Этапы не заменяют текущую приёмку ядра и безопасности. История рабочего стола и безопасное восстановление — P3, [#384](https://github.com/ZeroFantom/MysticEgo/issues/384).
- [ ] W0 — матрица возможностей Windows/Linux/Android, контракты и модель угроз.
- [ ] W1 — чтение состояния сетки, каталога приложений, ярлыков, истории дисков, периферии и драйверов в существующей диагностике.
- [ ] W2 — обратимое исправление/архив ярлыков, чистый рабочий стол, виджет-сетка программ, профили и откат раскладки; Android — собственный добровольный launcher.
- [ ] W3 — восстановление настроек, версий файлов, поддерживаемых snapshots и резервных копий.
- [ ] W4 — freeze, восстановление образа и системный rollback только после лабораторных испытаний и отдельных security gates.
- [ ] W5 — Knowledge/Observatory, безопасный REST/MCP, понятный интерфейс, тесты прав, отмены и отказов.

## Клубные сессии и переносимый Audit (C0–C5)

[Подробная спецификация](club-session-profiles.md). После текущих core/security gates; W4 (Freeze) не является обязательной зависимостью.
- [ ] C0 — роли, GuestId / GlobalUserId / session / OS mapping, матрица ОС, права и квоты.
- [ ] C1 — отдельный стандартный пользователь Windows/Linux для каждого нового посетителя, проверенный выход без штатного отката ОС.
- [ ] C2 — добровольное сохранение временного профиля, повторный вход, политика хранения и освобождение места.
- [ ] C3 — общая библиотека игр, совместимость и сравнительные измерения записи/скорости.
- [ ] C4 — вход Audit на Agent через одноразовый профиль, выборочная синхронизация с личным хранилищем, handoff, отзыв и обязательная очистка.
- [ ] C5 — Local Profile Store только для временных гостей, тесты клуба, Knowledge/Observatory, безопасный REST/MCP и восстановление.

## Подготовка Windows/Linux и распределённая сеть (N0–N6)

[Спецификация](linux-provisioning-secure-peer-network.md). N0 — контракты и модель доверия; N1 — автоматическая установка зависимостей/Plasma и виджетов после согласия; N2 — полноценные Linux клубные профили и обязательное удаление Audit-сессии; N3 — Local admission, настройка сети, защищённый RPC/SSH; N4 — подписанный контент и Local cache; N5 — добровольное P2P, relay, личный E2EE и офлайн; N6 — наблюдаемость, REST/MCP и физическая приёмка. Все этапы запланированы. Не заменяют действующие security gates.
