# MysticEgo development status and roadmap

Status snapshot: 2026-11-27. A merged change is not proof of deployment. Draft PRs are not released functionality.

| Area | Status | Next work |
|---|---|---|
| Desktop updates and release highlights | PR #86/#87 merged | Publish next release, verify installed Windows/Linux apps and restarts |
| Orchestra maintenance recovery | PR #85 merged | VPS staging with backups and compatible database schemas |
| Visible navigation MCP | PR #71 merged; 11/11 workflows passed | Interactive and permission verification on actual devices |
| Auth credentials | PR #73 merged, CI passed | Compromised password corpus, MFA/passkeys, key rotation |
| Traffic protection | PR #74 merged, CI passed | Provider WAF/L3-L4, cluster-wide limits, hub message admission |
| Browser session security | PR #75 merged; 11/11 workflows passed | HTTPS cookie deployment, XSS/CSP, session-family replay detection and integration tests |
| Capacity & resilience | PR #75 merged; 11/11 workflows passed | GPU/VRAM, tokens/sec, latency, all-node model pools, durable history, actual cloud billing |
| Timeweb rapid response | PR #75 merged; standby start code | Budget ledger, create VPS, verified readiness and fenced activation |
| Orchestra HA | Design, not implemented | Shared transactional registries, durable queue, storage replication, SignalR backplane, fencing, load balancer and failover drills |
| Independent analyzer | PR #75 merged | Independent primary metrics, durable history, self-cost measurements, separate failure domain |
| Computer Use / MCP | PR #72 merged; experimental | Windows/X11 testing, native permission enforcement, independent cursor and focus isolation |
| KDE Plasma / Windows settings | PR #72 merged; experimental | Native runtime validation, individual panel settings, safe desktop management |
| VRM handoff / lipsync / generation | PR #72 merged; CI passed | Runtime continuity, animation and generation integration |
| Localization / typography | PR #72 merged; partial coverage | English default, Chinese/Korean/Russian coverage, licensed bundled fonts, all desktop apps |
| Account permissions / sessions | PR #72 merged; experimental | Versioned consent, device-local grants for all native operations, revocation across connections and legacy tokens |
| License / studio / developer pages | Existing main pages and legal docs | Verify current document acceptance and all translations |
| Collective chat / profile | Existing main documentation | Verify voice, transcription, edits, replies, forwarding and profile status across clients |
| Development workspace | PR #77 and #76 merged; category selection and owner reconciliation | Real GitHub staging verification, notifications, per-user identity, distributed locks |

## Engineering standards
API and MCP controllers share application services; domain policies and persistence live behind abstractions. XML summary documents trust boundaries and behavior. Use authenticated identity, least privilege, bounded timeouts, cancellation and audited mutations. Measure performance before optimizing. Never enable Wayland native automation: Windows and Linux X11 are the intended desktop automation targets. No automatic provider spending based solely on model output.

## Release gates
Build .NET and frontend, run smoke/integration tests, verify Windows/X11 desktop workflows, database migration and rollback, security isolation and realistic staging load. Merge independent verified increments, not unfinished draft functionality. See PRs #72–75 and current GitHub Actions for live results.

Current integration: [PR #72](https://github.com/ZeroFantom/MysticEgo/pull/72) combines native automation, account permissions and presentation. Merged: 14/14 workflows and 264/264 browser checks passed. Presentation changes preserve account-scoped local settings when Auth returns a partial response; visual smoke uses persistent mocked account preferences. Production and physical-device verification remain separate.

## R3.2.41: оставшиеся проверки

- [ ] #102 — внешнее HTTPS-превью Telegram/VK после установки, включая /share и встроенный Audit.
- [ ] #94, #40 — реальная расшифровка речи и причина отказа LM Studio.
- [ ] #92 — специализированные и серверные переводы.
- [ ] #99 — продолжение персонального ассистента, реальные виджеты и сценарии.
- [ ] #100 — безопасная приёмка полного сброса только на одноразовом VPS.

## R3.2.42

- [ ] #104 — реальный SSH и обновление/запуск всех Desktop на Linux и Windows.
- [ ] #106 — верхний переключатель языка и MCP с подтверждением на реальном устройстве.

## План знаний, наблюдений и персонального контекста (2026-12-04)

Полный backlog: [Knowledge / Atlas / Observatory / Human Core](knowledge-atlas-human-observatory.md). Это будущая работа, не готовность. Текущие этапы стабильного ядра и безопасности не заменяются.

- [ ] K0 — доменные контракты, реестр источников, UX обычного человека, приватность и модель угроз.
- [ ] K1 — независимое ядро знаний, Obsidian-совместимый импорт, доказательства, открытые API, REST/MCP.
- [ ] K2 — Atlas, хронология, спутники, офлайн-библиотеки, локальный AI.
- [ ] K3 — Observatory/Lab, сети, компоненты, длительные измерения, игры и разработка.
- [ ] K4 — добровольная персональная активность, Input, Vision/Gaze, Voice, Bio/Neuro, Social (Telegram/VK), Taste (Pinterest), будильники и мобильное использование.
- [ ] K5 — Finance/Purchase Intelligence: собственные выписки, чеки, категории, бюджет и осторожный анализ покупательских привычек.
- [ ] K6 — персональный контекст, разрешённый AI, офлайн-синхронизация, безопасная коллективная статистика.

Приёмка каждого этапа включает проверку лицензий, полномочий, отзыв/удаление, происхождение данных, неопределённость, изоляцию и UX на реальных устройствах. Не выводить фактическое употребление товара из платежа продавцу.

## Рабочее пространство, история устройств и восстановление

[Спецификация и приёмка W0–W5](workspace-device-history-recovery.md). Этапы не заменяют текущую приёмку ядра и безопасности.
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
