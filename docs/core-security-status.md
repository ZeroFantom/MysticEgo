# MysticEgo — фиксированный план Core & Stable Release

Сверка 01.12.2026 по HEAD [f4bc5e9](https://github.com/ZeroFantom/MysticEgo/commit/f4bc5e91828c8a22d8b1487b38b52bb0b16f1d02). Этот документ заменяет разрастающуюся очередь подзадач; подробный исторический журнал сохранён отдельно в `core-security-history.md`. Подзадачи и дефекты относятся к своему блоку, не увеличивают число блоков. Новые продуктовые возможности — после stable или по явному согласованию владельца.

## Проверенная исходная точка

12/12 основных workflow успешны (Auth, Collective, Workspace, Capacity, Browser, UI Automation, Traffic, Control Graphs, Database Migration, Maintenance, Appearance, Project Map). Release R3.2.46 успешен; R3.2.48 failed в Android / Build preview and test routes, package skipped. [Run 46586666752](https://github.com/ZeroFantom/MysticEgo/actions/runs/46586666752). Эти результаты не доказывают production, полное MCP-покрытие или физическую приёмку. #238 — интеграционный PR; #212 — overarching draft. Main не изменять.

## Шесть блоков и критерии завершения

| № | Блок | Критерий завершения |
|---|---|---|
| 1 | Core Security: Auth, Recovery, Agent | Рабочие маршруты используют проверенные границы, старые пути не обходят их; live device/account/workload, отмена и журнал Agent, доверенный dispatch/consume, независимый anti-rollback, миграция старых ID, fresh recovery proof и writer-fenced publication проверены на изолированной среде. PostgreSQL/HTTPS и реальные сценарии отказа; физические ограничения явно зафиксированы. #47 #65 #90 #208 #210 #203 #207 |
| 2 | Storage & migration | Коммит изолированного SQLite→PG, проверка запуска Auth/restore/native↔Docker, функциональные границы DB (все существующие домены), отсутствие cross-domain SQL. #47 #65 |
| 3 | Reliability & data governance | Outbox/inbox, idempotency, distributed limits, inventory/retention/deletion/export, Vault и аудит ядра. #31 |
| 4 | MCP & developer automation | #213: полный каталог фактических HTTP/SignalR/IPC/MCP/локальных операций, типизированные авторизованные инструменты и явное согласие, браузерный и desktop record/replay, автоматизированная приёмка с evidence. Никаких универсальных обходных прокси, скрытого наблюдения или выдачи секретов. |
| 5 | Deployment & platform acceptance | #206: поддерживаемая топология, HA, native/Docker, desktop/mobile, обновления, rollback, реальные устройства и закрытие Android CI дефекта. |
| 6 | Stable release gate | Единая приёмка #212: полный CI, проверка всех пяти блоков, документация и инструкции восстановления, проверка открытых issues и PR, явное разрешение владельца на main/release. Не подменять готовность отдельных компонентов релизом. |

## Правила работы

- Всего 6 блоков. Текущий статус: 0/6 полностью приняты; многие внутренние компоненты уже реализованы и прошли CI.
- Активный блок 1. Работать комплексными изменениями, не превращать каждый метод, тест или дефект в новую верхнеуровневую задачу. Блок 1 включает всю оставшуюся цепочку Agent/Authority, не только клиент.
- Отчёт: только фактически завершённый объём, ссылки на commits/CI, оставшиеся критерии текущего блока и реальные блокеры. Не утверждать, что всё прошло, если CI не завершён.
- Пилоты не закрывают эпики; существующие #47/#65/#90/#208/#210/#203/#207/#31/#213/#206/#212 остаются открыты до доказанной приёмки. Не включать production и не публиковать stable без разрешения.
- Finance #204, Ether/Chaos #205 и следующие продуктовые домены остаются в ранее установленном продуктовом плане, но не расширяют эти шесть блоков. Юридическая/провайдерская оценка реальных платежей/KYC не отменяется.

## Блок 1 — текущая реализация

Управляемый Global/Local → Agent: регистрация одноразового dispatch после scoped peer admission, независимый PostgreSQL login с привязкой к installation, HTTPS consume с обязательной проверкой live device, opt-in Agent lifecycle fence на каждый HTTPS parent. Прямой Orchestra hub в строгом режиме исключён до отдельной приёмки. Новые SQL функции требуют явной независимой установки и отзыва legacy consume grants. CI и реальные PostgreSQL/TLS сценарии ещё не подтверждены. Старые идентификаторы нужно импортировать до активации; production не включён.

Сверка cc21de6: Auth CI 46587905706, job 142438206019, выявил CS0592 (SkipTool допускается только на методе), из-за чего 11 основных workflow завершились ошибкой компиляции. Исправлено расположение атрибута; добавлена проверка точных SQL ресурсов в существующей независимой PostgreSQL CI fixture под разными LOGIN ролями: атомарная регистрация/consume, повтор после открытия соединения, запрет неизвестного/чужого/просроченного dispatch, отключение установки, отсутствие прямых прав. Новый CI требуется; реальные HTTPS Agent↔Global/Local, импорт и Auth Recovery acceptance остаются в блоке 1.

Блок 1: добавлен независимый cutover gate, owner-only пакетный импорт исторических ID при отключённой установке, отрицательные PostgreSQL-тесты и реальный HTTPS Kestrel/JWT smoke фактического контроллера и клиента с синтетическим Auth/store. Импорт должен выполняться из доверенной исходной БД при остановленных writers; автоматический импорт и доказательство полноты не заявлены. CI требует подтверждения. SQL provisioning ещё не развёрнут; при уже установленной прежней версии SQL требуется отдельная аддитивная миграция, не повтор CREATE. План 6 блоков неизменен.

Блок 1 / Auth Recovery: независимый одноразовый challenge с проверкой текущего поколения/digest под row lock, отдельная capability для доверенного recovery coordinator; защищённый карантинный restore через VerifyAndConsumeAsync; публикация SQLite snapshot+encrypted ring под удерживаемым writer fence до CAS, неизвестный исход сохраняет encrypted artifact. Реальные PostgreSQL-тесты одноразовости/гонки/устаревшего proof и разграничения ролей добавлены. Новый CI не подтверждён. Публикация требует остановленного Auth и key-ring writers, доверенного исходного пути; защита от подмены файлов, независимый транспорт, production writer cutover и полная end-to-end приёмка остаются в блоке 1. Не активация restore. Для ранее развёрнутого authority требуется additive migration.

Сверка 97ac06b: 11/12 основных workflow успешны; Auth CI 46589060256, job 142442060931 упал на SQL 42601. Исправлены повреждённые dollar quotes/regex в recovery и execution migration SQL. В существующих Users/Roles HTTP controllers подключены guarded операции активации/паролей и шесть RBAC mutations через отдельный fresh Auth scope, live session check и mutation-only PostgreSQL VerifyFull. Opt-in `Authorization:Recovery:GuardUserAndRoleMutations`; при включении эти маршруты не используют legacy fallback. Другие writers (создание аккаунта, logout/session/device/MFA/workload/external paths), проверка гонки отзыва с мутацией, end-to-end HTTP и новый CI ещё не приняты. Это не полный строгий режим Auth и не production activation. Шесть блоков без изменений.

Блок 1: интеграция guarded logout (exact refresh row), revoke-all/revoke-others/single session и managed identity provision/revoke (только активный account admin, не legacy Orchestra peer), device grant revoke с точным GrantId. Legacy consent review/approve в opt-in режиме отказаны до безопасной атомарной интеграции и доказательства локального consent. Это ограничение совместимости, не production switch. Сохраняется legacy режим без флага. Новый CI и HTTP-приёмка не подтверждены; MFA/refresh replay/прочие writers не считаются покрытыми. План шесть блоков.

Блок 1: интегрированы Passkey registration completion/revocation в существующем localhost Development pilot, guarded DarkIdentity mobile candidate enroll/revoke с повторной проверкой пароля и assured session под account lock, раздельные receipt kinds; legacy startup workload key revisions запрещены при guarded flag. Корневой DarkIdentity и TOTP enrollment/retirement/recovery не имеют рабочих публичных HTTP маршрутов, не открывались; соответствующие внутренние guarded API остаются. CI и интеграционные HTTP сценарии ещё не подтверждены. Полной защиты всех writers (в частности login/refresh replay, внешние identity flows, consent review) пока нет. План 6 блоков неизменен.
