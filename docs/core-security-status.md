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
