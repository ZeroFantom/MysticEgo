# MysticEgo BETA7 R3.2.46

## Changes
- Update center with actual reported milestones, worker heartbeat, explicit blocked-update reasons and signed publication-event discovery.
- GitHub quota cooldown and bounded retries for transient network errors; existing exact candidate, archive checksum and rollback protections retained.
- Responsive modal layout, account security, runtime self-tests, monitoring and world journey interfaces.
- Local monitoring availability probes and owner-controlled external HTTPS access via Caddy, authentication and a single public client IP.
- Android download discovery and a separate protected signed APK distribution workflow.
- Google and developer GitHub account linking, revised Telegram/VK linking UI and translation extensions.

## Deployment gates
- Existing R3.2.45 is not overwritten. R3.2.46 must pass the candidate checks before main publication.
- Configure the signed release webhook and verify real deliveries; event-driven updater does not periodically query GitHub on idle cycles. A manual discovery check remains available.
- OAuth credentials, persistent keys and real-provider staging acceptance are required before enabling providers. New Google/GitHub linking is not standalone sign-in. Personal GitHub linking does not grant developer or repository rights.
- Android APK publication requires a persistent signing key, protected environment and device acceptance; no unsigned/debug APK will be distributed as production.
- External metrics access requires DNS and compatible Caddy; raw service ports remain local.
- Do not delete update guards or reset the database to resolve update errors.


## Навигация, оформление и доставка обновлений

- Веб-панели объединяют навигацию в раскрываемые группы. MCP раскрывает группу перед видимым переходом в рамках сессии пользователя.
- Тема и палитра меняются плавно в браузерах с View Transition API. Перед сменой темы браузер предварительно декодирует иллюстрации. Настройки уменьшения движения учитываются.
- CloudDesk, AuditDesktop, AgentDesktop и LocalDesktop используют публичный сигнал Orchestra и сверяют установщик и SHA-256 по GitHub. Более свежий релиз заменяет ранее подготовленный после проверки.
- Карта компонентов и маршрутов MCP генерируется из репозитория и проверяется в CI.
- Панель различает квоты анонимного доступа и подключённого токена. При ограничении API отображает время следующей попытки и ссылку на страницы GitHub.
