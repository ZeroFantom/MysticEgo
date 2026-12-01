# MysticEgo — актуальный статус Core & Security

Сверка 01.12.2026. Проверенная база: [40e9bd6](https://github.com/ZeroFantom/MysticEgo/commit/40e9bd629105eb92878d24c46a64a3668b635ecb), [Auth CI 4/4](https://github.com/ZeroFantom/MysticEgo/actions/runs/46562752500). Main: 6427147. Интеграция #212 остаётся draft. Из 20 workflow проверенной базы: 16 успешных, 3 ещё выполнялись, MCP gate намеренно не пройден. Статус ниже относится к пилотам и изолированной приёмке, не к production.

## Подтверждённые результаты

- [x] ~~R3.3.1: пилот проверки актуальной сессии, replay, строгих границ и отзыва соединений.~~ #90. Полное покрытие рабочих маршрутов ещё не подтверждено.
- [x] ~~R3.3.2: пилоты ключей JWT, Workload Trust, scoped peer admission.~~ #90. Рабочие флаги, отдельные хосты и отзыв всех ключей ещё не приняты.
- [x] ~~Локальный Computer Use: ограниченное согласие, отмена локального исполнителя, привязка Auth.~~ #213. Ручное сопряжение; реальная отмена системной команды Agent и end-to-end TLS/физические устройства ещё не приняты.
- [x] ~~Auth migration: инвентаризация схемы, типизированная репетиция SQLite→PG, FK, digest, sequence, исторические типы.~~ #47 #65. Только rollback-only тест, не рабочий перенос.
- [x] ~~Приватный снимок, SQLite writer fence, AES-GCM envelope, Data Protection ring, quarantine restore.~~ #47 #65. Нет production activation, отдельная custody и Windows ACL остаются открытыми.
- [x] ~~Независимый recovery authority: поколение, signed freshness, CAS, тестовое разделение ролей.~~ #47 #65. Не развёрнутый сервис; одноразовый challenge и постоянный внешний anti-rollback floor ещё не завершены.
- [x] ~~Security mutation guard: одно/все сеансы, транзакционная квитанция, сверка подтверждённого commit.~~ #90. Только доверенная сверка исходного Auth.
- [x] ~~Смена собственного пароля, административный сброс, деактивация/реактивация аккаунта — guarded пилоты.~~ #90. Проверено Auth CI 46562752500. Рабочие контроллеры используют прежний путь.
- [x] ~~MFA TOTP, Passkey, DarkIdentity, синтетические KYC/age/eligibility primitives и локальная приёмка.~~ #208 #210 #203 #207. Закрыто только создание внутренних компонентов и синтетическое тестирование; не эпики, не production.
- [x] ~~Шестиролевая лаборатория, браузерная приёмка, инвентаризация-кандидаты MCP и блокирующий CI.~~ #212 #213. Не физическая/production приёмка и не полное покрытие MCP.

## Текущая очередь — R3.3.4

- [x] ~~Пилот отзыва обычной назначенной роли.~~ [Auth CI 4/4 на 8ddfeca](https://github.com/ZeroFantom/MysticEgo/actions/runs/46563526537). Не production.
- [x] ~~Пилот назначения обычной роли.~~ [Auth CI 4/4 на 5f78883](https://github.com/ZeroFantom/MysticEgo/actions/runs/46564840906). Не production.
- [x] ~~Пилот изменения разрешений обычной роли.~~ [Auth CI 4/4 на 5a6fec2](https://github.com/ZeroFantom/MysticEgo/actions/runs/46565696714). Не production.
- [x] ~~Пилоты изменения определения и удаления обычной роли.~~ [Auth CI 4/4 на 37ff086](https://github.com/ZeroFantom/MysticEgo/actions/runs/46566363281). Не production.
- [x] ~~Пилот создания обычной неназначенной роли с начальным набором разрешений.~~ [Auth CI 4/4 на 87c52e4](https://github.com/ZeroFantom/MysticEgo/actions/runs/46567019328). Не production.
- [ ] Пилоты подтверждения регистрации и вывода TOTP-фактора: код и тесты добавлены, CI ожидается.
- [x] ~~Пилот восстановления/замены TOTP через DarkIdentity.~~ #237 merged into acceptance; Auth Security workflows succeeded on 5855319. Не production.
- [ ] Guarded Passkey registration/retirement: Auth Security CI 46569748986 succeeded on 278fafd; full integration pending (#238). No production routes.
- [ ] Guarded DarkIdentity root provisioning/replacement/revocation: Auth Security CI 46570049263 succeeded on e80c32e; full integration pending. Synthetic keys only.
- [ ] Guarded workload key revision registration/rotation/revocation: Auth Security CI 46570371905 succeeded on 9bc65f3; 16 non-release workflows succeeded. Legacy writers remain open.
- [ ] Guarded managed identity provisioning/revocation: internal administrator-session pilot and independent authority smoke added; CI pending. Live legacy device-token revocation remains open.
- [ ] Guarded device grant revocation and scope withdrawal: exact owner/session/generation, transactional receipt, independent authority smoke added; CI pending. Auth CI 46571550957 succeeded. Legacy writers remain open.
- [ ] Guarded device approval and append-only generation IDs: Auth CI 46571975791 succeeded on 17d21d5; additive SQLite/PostgreSQL schema and existing current generation backfill.  Previously overwritten legacy generations cannot be reconstructed; require fresh local grants at cutover. No production endpoints.
- [ ] Passkey, жизненный цикл корневых ключей DarkIdentity и workload/device grants — guarded mutation coverage. Проверить конкуренцию старых путей, distributed permissions, JWT и действующие соединения.
- [ ] Надёжное доказательство исходной live Auth DB, one-use challenge, защищённый транспорт независимого Authority, writer-fenced publication, безопасная сверка неопределённых результатов, retention.
- [ ] Полная схема ролей Auth, проверяемый перенос с фиксацией в изолированную PG, приёмка реального Auth после переключения, восстановление и native↔Docker с одним хранилищем. Не менять production до приёмки.
- [ ] Функциональные границы DB: Auth, Orchestra, Collective, Assistant, Creator, Finance, Vault, World/Soul, Global, Local, Agent, Audit, Diagnostics, Observability; никакого cross-domain SQL.
- [ ] Найти фактический Agent receiver, обеспечить авторизованную отмену и проверить неизвестный исход/уже выполненные действия.

## После миграции

- [ ] R3.3.5: transactional outbox/inbox, idempotency, distributed limits, data inventory/retention/deletion/export #31; Vault и итоговый аудит ядра. #208/#210/#203/#207 остаются открытыми до полной приёмки и правовой/провайдерской оценки.
- [ ] #213: полный каталог фактических HTTP/SignalR/IPC/MCP/локальных операций и evidence; типизированный gateway, локальное согласие, безопасные тестовые сценарии; никаких общих прокси, скрытого наблюдения или выдачи секретов. Stable gate должен остаться блокирующим.
- [ ] R3.4: топология, HA, deployment, desktop/mobile и физическая приёмка #206; затем отдельные продуктовые домены по утверждённому плану.
- [ ] R3.6 Finance #204, R3.7 Ether and Chaos #205, R3.8 Observability. Не активировать реальные платежи/KYC без владельца и нужных проверок.

Issues #47, #65, #90, #208, #210, #203, #207, #31, #213 не закрывать на основании отдельных пилотов. Следующая сверка по фактическому HEAD и CI, а не по историческим пометкам «CI pending».

- [ ] Device token live validation pilot: RSA trust ring, exact device JWT claims and live identity check, synthetic tests; CI pending. No network endpoint or live connection cancellation yet.

- [ ] Opt-in device bearer validation route and fail-closed HTTPS client; no positive cache, client smoke added. CI pending. Production callers and real HTTP acceptance not switched; connection cancellation remains open.

- [ ] Orchestra opt-in live device checks for peer admission, club enrollment and device configuration; named HTTPS client and controller smoke added. CI pending. Strict local peer cache and established connections still open.

- [ ] Strict peer admission client gate (`Node:RequireFreshPeerAdmission`): requires managed scoped peer mode, never uses legacy cache or fallback; startup validation and smoke added. CI pending. Orchestra must separately require scoped admission and live workload trust; no production switch or full deployment acceptance.

- [ ] Shared node HTTP live device boundary (`Node:RequireLiveDeviceValidation`): configured HTTPS client, post-authorization device checks, mixed token-use rejection, classification smoke. CI pending. Applies to services using Bootstrap.UseNode; alternate hosts, anonymous credential exchanges, secondary parent headers and ongoing SignalR/MCP connections require separate acceptance. No production activation.

- [ ] Scoped SignalR filter revalidates original authenticated device bearer on connect, invocation and periodic monitor when live device mode is enabled. Global/Local strict startup requires scoped admission; token expiry closes connections. CI pending. Other hub hosts and MCP stream cancellation remain open; no production activation or proof of native command interruption.

- [ ] Diagnostic MCP request live-account guard: initial/periodic/final authorization, cooperative cancellation and suppression of revoked results; smoke added. CI pending. No persistent MCP transport yet; workspace/capacity/other MCP routes, executor cancellation and committed effects require separate acceptance.

- [ ] Workspace and Capacity MCP share opt-in live account request guard, recheck owner/team access, suppress results after revocation; monitor joined before final response decision. Controller metadata smoke added; CI pending. Generic MCP mapper exposure and real endpoint revocation/remote cancellation remain to be verified.

- [ ] Generic MCP transport disabled: legacy MapMcpEndpoints fails closed without registering routes; DI remains available for typed domain controllers. Static architecture gate checks mapper and core/service call sites. CI pending. No claim of complete runtime route/tool coverage; #213 remains open.

- [ ] Agent SignalR receiver execution epoch: disconnect/reconnect/stop cancels connection-local invoker token, old progress/results cannot intentionally route via new connection; epoch smoke added. CI pending. Explicit per-command cancellation message for live connection, alternate receivers, physical side effects and actual cancellation acknowledgment remain open.

- [ ] Addressed Agent cancellation: server best-effort CancelExecution to original connection on timeout/caller cancellation/transport failure/revocation; receiver execution ID single-use per generation, bounded tombstones, isolated leases and early-cancel smoke. CI pending. No delivery acknowledgement, process termination proof, or protection against reconnect replay across generations; capacity exhaustion denies new executions until generation reset.

- [ ] Agent cancellation acknowledgement: typed client-result receipt bound to originating connection and execution ID; distinguishes token requested, early start blocked, already seen, capacity blocked and unavailable. Unknown command outcome is never rewritten. Receiver smoke added; CI pending. Legacy agents without confirmed handler cannot acknowledge or receive this confirmed cancellation path; disconnect/timeout cancellation remains separate. No process termination proof or durable receipt storage.

- [ ] Native executor cancellation audit pilot: playback last-moment cancellation and focus checks, partial mouse-down cleanup, final cancellation check; process termination waits up to three seconds for actual exit and distinguishes unconfirmed exit; launch handle disposed without killing unrelated shell targets, integration probe propagates caller cancellation. Synthetic effect checkpoint smoke added; CI pending. Native Windows input, power scheduling and process behavior require real device tests; no rollback of committed effects, no atomic OS/cancellation guarantee.

- [ ] Durable execution reservation pilot: `Node:RequireDurableExecutionLedger` with explicitly provisioned `Node:ExecutionLedgerPath`; SQLite primary-key insert committed before invoker, shared across AgentBackgroundService hub clients, storage errors deny; tests for concurrent reservation/reopen/missing file. CI pending. Initialization API only, installer integration and retention/backup fencing pending. No cancellation tombstones across generations, durable terminal outcome or effect atomicity. Restoring an old ledger or alternate local receiver is outside this pilot. Do not delete reservations or auto-create a missing ledger.

- [ ] Durable Agent lifecycle pilot: additive SQLite state/cancel flag, single-use start transition, early cancellation tombstone, receiver outcome recorded before report, unknown on invoker exception; smoke added. CI pending. Returned states describe invoker return, not physical effects. Incomplete reserved/running rows remain blocked and outcome unknown after crash; no automatic retry, no durable remote acknowledgement, no rollback fencing or installer integration. Cancellation receipt becomes unavailable if persistence fails.

- [ ] Native installer durable execution ledger pilot: explicit `--enable-durable-execution-ledger`, stable data/agent-execution/execution.db, sticky activation marker and prior service config, fail closed for missing or incompatible store, explicit Agent local initialization/validation commands, Windows updater preserves SQLite sidecars and marker. Static architecture checks added; CI pending. Native installer only; Docker, desktop station packages, full reset/restore fencing, OS ACL verification and end-to-end install/update acceptance remain open. No production activation.

- [ ] Docker installer and station launcher durable ledger pilot: host bind outside container volumes, sticky marker, explicit init/validation; station data survives revision switch, each candidate binary must confirm support before protected launch. Static checks added; CI pending. Station activation requires explicit installer flag (Desktop UI not wired), Docker config-only cannot initialize. Existing running older binaries, privileged filesystem rollback, cross-install identity/reset, Compose/Windows/Linux real acceptance and full ACL verification remain open. No production activation.

- [ ] Execution anti-rollback pilot: independent single-use reservation authority contract and trusted PostgreSQL adapter, separate explicit schema with restricted consume function, local lifecycle wrapper consumes before start and for early cancellation. Local SQLite restore/fail-closed smoke uses synthetic authority. CI pending. Not wired to Agent production transport: authenticated installation binding, authorized dispatch proof, secure service endpoint, actual independent PostgreSQL tests, migration of prior reservations, rollback fencing of authority itself and production cutover remain open. No direct Agent database credentials.

- [ ] Execution Authority HTTPS client pilot: fixed provisioned HTTPS origin and installation, POST single-use consume contract, bounded bearer, no redirects/proxy/cookies in default transport, no automatic application retry, 204 new/409 consumed only, other responses fail closed; synthetic transport tests added. CI pending. No server endpoint or Agent registration: authenticated exact installation and independent authorized dispatch proof must precede consumption; live credential validation, cancellation-specific authorization, real TLS/PostgreSQL and migration still required. No claim of production anti-rollback.
