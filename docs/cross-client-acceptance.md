# Cross-client acceptance — MysticEgo

Каждая пользовательская функция должна иметь матрицу применимости: Web Orchestra/Audit, Android native/embedded WebView, AuditDesktop Windows/Linux, Local/Agent Desktop, CloudDesk, Plasma 6, OBS при необходимости. Общая React-страница не доказывает приёмку нативного контейнера. Для неприменимых клиентов указывать основание, а не расширять полномочия. Не считать CI заменой испытания установленного приложения. Проверять реальные данные, загрузку/ошибки/offline, смену аккаунта, локализацию, масштабирование/клавиатуру/TalkBack, reduced motion, права и отзыв. Для мобильных экранов — 48dp, IME, узкий экран/landscape; для Plasma — компактное и раскрытое представление, Plasma 6 X11/Wayland без расширения возможностей автоматизации ОС. Не хранить банковские ключи, сессионные токены и приватные суммы в QML, уведомлениях или launcher. Для desktop проверить обновление, вход, маршрутизацию и выход, для Android — подписанный APK и физический телефон. CloudDesk — конфигурация/health развертывания, без доступа к личному финансовому реестру; Local/Agent — только функции их роли.

## Funding pilot

| Клиент | Реализация | Приёмка |
| --- | --- | --- |
| Audit Web / Desktop shared UI | Creator Hub, цели, OBS, список заказов, новый вход с AuditHome | Windows/Linux packaged client, account switch, narrow view pending |
| Orchestra | Финансы владельца и история | Owner/non-owner/device HTTP tests pending |
| Android Preview | Новые фиксированные deep links audit-creator и orchestra-funding, пункты native More; экран общей HTTPS-панели | Unit test added; device, WebView, APK and touch acceptance pending |
| Plasma Audit / Orchestra | Новые кнопки Creator Hub / Финансы проекта, открывают каноническую HTTPS-страницу | Launcher only; real Plasma 6 acceptance pending; no live financial widget |
| OBS | Goal Browser Source, capability links | Windows/Linux OBS and reverse proxy pending |
| CloudDesk | No new controls in this PR | Deployment feature-gate health/config UI pending |
| Local/Agent | No finance records | Role boundary; no new permissions |

PaymentOrders, CreatorFunding and Funding feature gates remain off by default. No real payment integration or native credential transfer. A launcher is not a native live-data widget. For future live widgets use explicit scoped authentication and minimal projection, no global tokens in QML. Before closing a feature record the tested versions/platforms and actual evidence or open gaps.

## MFA account security (#208; core PR #202 / clients PR #209)

Read-only MFA state comes from Auth GET /api/auth/mfa/status through existing authenticated gateway. Requires live account session, no service/device token, no factor ID/seed or challenge returned. Enrollment remains unavailable; missing endpoint/error is unknown, not "not enrolled". Client panel keyed to account scope; no local status grant. Shared form remains local HTTPS development pilot only.

| Client | Implementation | Acceptance gap |
| --- | --- | --- |
| Audit / Orchestra Web | Shared MFA sign-in pilot and read-only account security panel | Combined core/client HTTPS test, localization, account switch, responsive and accessibility checks pending |
| Android | Fixed audit-security and orchestra-security routes; native tools item opens trusted first-party WebView | JVM route tests added; signed APK/device/WebView test and native MFA session ceremony pending |
| Audit / Agent Desktop Windows/Linux | Account security launcher opens configured HTTPS origin in system browser with fixed role-specific path; no token or challenge handoff | Packaged client test, browser separate login; native account MFA entry not implemented |
| Local Desktop | Account security launcher opens configured Global HTTPS /account-security | Actual Global route/role acceptance and native MFA entry pending |
| KDE Plasma 6 Audit / Orchestra | Fixed HTTPS account-security launcher links | Launcher only, no status telemetry, QML tokens or native MFA; actual Plasma test pending |
| CloudDesk | Existing Orchestra browser entry; no new authority or personal factor management | Topology login MFA and deployment readiness remain separate work |
 
No production MFA enrollment or activation. Do not equate opening browser with authenticated desktop session. No new credential transfer via deep links. Server-side account authorization remains authoritative. Never run real MFA/KYC verification during automated health checks.

## Passkeys local browser login (#210; core PR #202 / clients PR #209)

Shared PasskeySignIn.tsx is capability-gated to secure HTTPS localhost, same-origin configured Auth address, WebAuthn API availability and passkeyPilot status. Browser calls navigator.credentials.get with required UV, exact localhost RP, bounded challenge/credential descriptors; sends serialized assertion and optional TOTP (server requires it for protected accounts), no password, no refresh token or ceremony UUID in JS. Existing session restoration and account match checks used; competing sign-in choices hidden while form active. Cancellation clears pilot cookie, not server cooldown. Synthetic test accounts only. No UI enrollment/revocation, native Android Credential Manager, production asset links, Windows/Linux device or Plasma acceptance claimed. Shared UI build and actual browser TLS/WebAuthn integration still pending; CI queued or not yet reported. No public activation.

### Passkey management pilot (#210)

Shared AccountSecurity panel PasskeyManagement is account-scope keyed and requires HTTPS localhost, same-origin configured Auth address, live bearer, WebAuthn availability and advertised passkeyPilot. Own key list displays short hash, creation time and active/revoked status; explicit registration and revocation actions require current password and TOTP when configured. Calls navigator.credentials.create with ES256, resident key and required UV; serializes attestation only, no private key access, no secrets stored in browser storage. Registration password held in component memory until completion then cleared; cancellation does not reset server cooldown. Revocation warns that refresh sessions will be revoked; existing session polling/refresh detects logout, not instant close of every independent connection. Native Android, desktop and Plasma device tests, real TLS browser ceremony, localization and accessibility remain pending; public enrollment disabled. CI pending.

## Passkey management pilot (#210)

Shared AccountSecurity panel renders own scoped key summary and registration/revocation only when HTTPS localhost WebAuthn and server capability are available. Explicit selection and confirmation, current password plus fresh TOTP for protected accounts, ES256 resident key with UV required, navigator.credentials.create, serialized attestation, same-origin authenticated management routes. Password, TOTP and challenge not persisted in browser storage, abort pending operation on unmount (server may already have processed a submitted request), display errors rather than an empty success state; refresh-session revocation requires fresh login. No automatic root promotion or hardware attestation. Test-only account scope, current branch CI and actual combined HTTPS browser/hardware acceptance pending. Android native Credential Manager, desktop device testing and Plasma launcher acceptance remain open.

### Android platform WebAuthn preparation and desktop handoff (#210)

Android app is first-party WebView based, not a separate native token client. Add pinned AndroidX WebKit 1.14.0 and Credentials / Credentials Play Services 1.6.0-beta02 (the versions in Android's WebView integration guide; prerelease credential dependency requires review before stable release). PasskeyWebView checks WEB_AUTHENTICATION feature and enables only WEB_AUTHENTICATION_SUPPORT_FOR_APP, not browser-wide support. Disabled by default; build property mysticegoPasskeyCertificateSha256 must specify exact approved uppercase 64-hex APK signer, release application ID ru.isdarkline.mysticego only, single current signer checked at runtime. Debug ID, missing/mismatched signer and unsupported WebView remain disabled. Existing HTTPS trust boundaries, SSL rejection, no JavaScript bridge and existing authentication remain unchanged. Unit test covers signer gate; actual provider calls and physical device still untested.

Offline review-only assetlinks generator:
```sh
python3 mobile/android/release/prepare-passkey-assetlinks.py signed-release.apk --expected-sha256 APPROVED_64_HEX
python3 mobile/android/release/test_prepare_passkey_assetlinks.py
```
Replace APPROVED_64_HEX with the independently approved signing certificate fingerprint (not a private key). Android SDK apksigner and apkanalyzer must be in PATH or explicitly supplied. Tool verifies APK signature, exact release application ID and single matching signer; outputs only get_login_creds relation to stdout. Do not blindly overwrite existing /.well-known/assetlinks.json; review and merge with other approved statements. No file published. Do not enable the build flag until approved domain association and server acceptance are tested. Server currently accepts only HTTPS localhost pilot origin; native Android signed origin android:apk-key-hash:<base64url SHA256> must be reviewed and pinned separately, never trust caller-provided origin, debug certificates or wildcard Android origins. No actual Android passkey registration or login available yet.

CloudDesk adds fixed first-party account security system-browser launcher, no account token, topology credential or challenge transfer. Audit/Agent/Local Desktop and Plasma retain existing HTTPS handoffs; no native desktop session issued by browser navigation. Windows Hello, Linux FIDO2, Android Credential Manager and Plasma actual end-to-end testing pending. Existing client architecture and server security gates remain in force. References: https://developer.android.com/identity/sign-in/credential-manager-webview and https://developer.android.com/identity/passkeys/architecture.

## Identity Center local KYC status pilot (#206)

Shared AccountSecurity includes a read-only IdentityCenter for secure localhost/127.0.0.1 and exact same-origin Auth only. Discover kycStatusPilot via browser status before making authenticated GET; bearer only, credentials omitted, no redirects/cache, bounded request time, abort on unmount/token change. Hidden without capability, unavailable on invalid responses, exact state/verificationAvailable=false schema. recorded-verified means stored confirmation, not permission to play/pay. No start, uploads, provider links, PersonId, age, eligibility, or administrative data. Depends on paired core PR #202 (browser relay commit 1754395); this permanent client branch remains draft, no merge. Shared web code only; actual Audit/Orchestra rendering, translation dictionaries, native Android/Desktop/Plasma, paired integration and accessibility acceptance pending. Russian source labels use existing locale hook; no claim of completed localization. CI pending.

### Identity Center client acceptance preparation (#206)

Extracted pure read-only contract and same-origin gate, remount panel on token/endpoint change to prevent painting the previous session status, added status/request/cancellation tests to frontend build and Russian/English/Chinese/Korean catalog entries. Existing Android deep links, Audit/Agent/Local Desktop, Plasma and CloudDesk account-security handoffs already navigate to the correct fixed page; added source-contract checks rather than duplicate launchers. These production-domain handoffs do NOT enable the localhost-only KYC panel; no native KYC or administrative access. Actual browser rendering/physical device/paired integration remains pending. Administrative diagnostics require a separate service-scoped non-personal contract, not own-user status relay. CI pending.

### Identity Operations UI / CloudDesk handoff (#206)

Orchestra Capacity includes a read-only local HTTPS panel with explicit refresh, exact fixed same-origin route and strict six-field aggregate parser. No automatic polling, raw upstream response or cached fallback. Token/endpoint remount and abort prevent stale UI data. Server owner/active-session checks remain authoritative. CloudDesk unpackaged development build can show a system-browser launcher only with MYSTICEGO_IDENTITY_OPERATIONS_ORIGIN set to an exact HTTPS localhost/127.0.0.1 origin; packaged builds remain disabled. No renderer-supplied URL, token or key; fixed /infrastructure/capacity destination and independent browser login. No native telemetry or production activation. Added translations and contract tests. Paired runtime acceptance and actual CloudDesk browser handoff pending; depends on core 7c040c4.

### Identity Observability charts and replica heartbeat (#206)

Separate manual-refresh panel inside the existing local HTTPS Orchestra Identity Operations gate; strict 24 UTC-hour, fixed categories, count totals and heartbeat validation. Stacked hourly SVG with accessible table, error/duration counts, quarantine and observed/stale replica bands. Clears old state on refresh/failure, aborts on remount/session change; no automatic polling or credential transfer to CloudDesk. The existing status panel no longer displays legacy placeholder worker health. CloudDesk existing local browser handoff reaches the same Capacity page. Translations and frontend contract tests added. Requires paired core metrics route (7d7158c); actual runtime/browser acceptance pending. No production activation.

## R3.3.5 isolated integration acceptance (01.12.2026)

Source heads: core 9fcd7a6 (#202), clients 9b8665f (#209). Combined via #211 into integration/r3.3.5-acceptance (2b06c0d), no shared changed paths and no main merge. Core 13/14 workflows passed; old R3.2.48 Android release job failed resolving dependencies. Client 15/15 passed. These independent CI results do not replace combined acceptance.

Added real loopback HTTPS MVC/JWT controller fixture using ephemeral pinned TLS certificate and synthetic Auth transport. Checks owner/role/token-use, local origin/forwarding/selector/default-off, separate signed workload proof, exact status+metrics DTO, live session pre/post validation and upstream failures. This is a controller integration test with stubbed Auth, not a fully deployed browser/real database test. Gate: all combined non-release CI; investigate release dependencies; actual paired Auth+Orchestra HTTPS and rendered Audit/Orchestra; physical Android/Desktop/Plasma and CloudDesk; permission review, migrations, failure/restart; no pilot activation, paid provider, actual KYC or merge until explicit acceptance. Keep both permanent branches. Production policies and legal/provider acceptance remain independent.

## Paired local runtime acceptance

The integrated 8bdc85f snapshot passed all 18 workflows. Run from repository root with .NET 10 SDK:

```bash
dotnet run --project tests/CollectiveHttpSmoke/CollectiveHttpSmoke.csproj -c Release -- --identity-runtime
```

This isolated headless two-host fixture uses ephemeral loopback ports, pinned self-signed HTTPS certificate, disposable SQLite and generated RSA keys; actual AccountSessionsController, KycStatusPilotApi, WorkloadTokenApi (extracted unchanged from Auth Program), IdentityOperationsPilotApi, Orchestra controller and BrowserKycStatusPilot.Handle over real HTTP, with no mocked upstream transport. Tests stored KYC isolation, seeded aggregate transport, independent workload revocation, session revocation and Auth outage. Does not launch full production application startup/middleware, browser UI, hosted worker or physical clients. No external address, production DB, actual provider or environment secrets; cleans temporary fixture on normal exit. Also included in regular CollectiveHttpSmoke. New combined CI pending. Full app/browser acceptance remains open.

## Six-role local application startup lab

5c73c1f passed all 18 combined workflows. Reuses LabPackage and LabHost (same installer used by CloudDesk), not a new deployment system. Run from a dedicated source checkout with .NET 10 SDK and Node.js 24:

```bash
dotnet run --project tools/MysticEgo.Installer/MysticEgo.Installer.csproj -c Release -- --pack-lab
dotnet run --project tools/MysticEgo.Installer/MysticEgo.Installer.csproj -c Release -- --lab --acceptance-lab --no-lm --no-browser
```

Fresh temporary directory every invocation; no output override, remote target, inherited app configuration or production data. Ports default to role port +10000 (Auth 15400, Orchestra 15500, Global 15100, Local 15200, Agent 15300, Audit 15350). All ports preflight before starting, then per-role recheck. Uses actual production application startup with generated credentials, no external KYC or identity pilots, no model setup/discovery or automatic agent updates. The application environment is isolated by an allowlist, but this is not an OS/network sandbox; run in a disposable non-admin VM for strong isolation. Report covers process health and HTML shell only, not topology/commands, rendered browser, HTTPS identity pilot or hardware. Ctrl+C stops owned processes; --acceptance-check exits after report. Temporary data/logs/password are retained for inspection; delete only that printed directory after shutdown. Build may download public dependencies; no paid provisioning. New CI pending; full application startup itself not yet executed here.

Dedicated PR workflow R3.3.5 six-role local startup is scoped to the same-repository acceptance branch, read-only permissions, no persisted checkout credential, no deployment secrets, no external infrastructure. Builds panels, reuses packaged web output, runs the actual six-role startup in finite check mode and uploads only the allowlisted non-secret success report (no service logs, credentials or database). Other CI runs remain separate. Initial execution pending.

## Real local browser and node announcements

First six-role startup workflow 46530208044 passed (actual application startup and HTML shell checks). Added frontend/visual/runtime.mjs using the packaged installer and an owned LabHost subprocess. Fresh fixture, fixed loopback origins only in browser, Firefox (no fake API or browser metadata), generated test owner password held in memory, real sign-in and current session API, account-security render and logout, viewport 390/1440, screenshots only after successful authenticated render. Six surfaces: five role panels plus Orchestra-hosted Audit portal. HTTP lab asserts HTTPS pilot panels remain hidden. Read-only node list poll checks four direct parent announcements by kind and exact local URL, not managed topology or command execution. Finite startup timeout and stdin stop, result labels only; CI uploads screenshots and result JSON, not fixture data, tokens, credentials or raw logs. Tests may uncover actual runtime gaps; new CI pending. Physical devices, real HTTPS browser pilot, model and command routing remain separate acceptance gates. No external provider or production activation.

## Distributed command and MCP acceptance — first read-only slice

92ed814: 18/19 workflows passed. Real startup and all four direct announcement checks passed; Firefox first mobile Orchestra scenario failed, old script logged only scenario label. Fresh-browser privacy modal was not handled (probable blocker, not confirmed by old log). Now explicitly dismiss optional discovery via UI, handle optional release dialog, record fixed checkpoints without raw errors, run browser cases independently. Add fixed read-only system.info dispatch from Local and Global to the actual owned fixture Agent (direct SignalR links, not a proven four-hop Orchestra relay); require same agent identity, published capability, anonymous denial and successful result. Orchestra diagnostic MCP tools/list, node.status, unknown tool rejection and anonymous denial, no model-generated or mutating tools. No hardware inventory or raw response in reports. AI/LM Studio not started or contacted; model inference remains separate. New CI pending.

## Local model contract and explicit live check

ad32e23: real startup, four node announcements, Local/Global system.info and Orchestra read-only MCP all passed. All twelve real Firefox cases reached logout, failed there; prior localized label was brittle, now use the single button in the opened AccountMenu and separate checkpoints (menu/click/response/form). No auth relaxation. Android Preview dependency download failed HTTP 429; both release workflows passed. New CI pending.

```bash
dotnet run --project tools/MysticEgo.Installer -c Release -- --lm-check --model-role orchestra
```

Explicit live probe uses existing local LM Studio 127.0.0.1:1234 with MYSTICEGO_LMSTUDIO_TOKEN if already supplied by local environment. No token creation, installation, model downloads/loading, auth changes or tool execution. Reports fixed status/family/auth-configured only, no raw error or token; requires exact synthetic response. Synthetic transport regression verifies loaded instance selection, Qwen3 OpenAI and Qwen3.5 native replies, auth rejection without fallback, unloaded model, unexpected response and tool proposal shape. This is separate from the already passed real diagnostic MCP tests; no actual AI→MCP end-to-end execution or real model verified in CI. Do not disable authorization or create tokens via undocumented endpoints.

## Mandatory stable-release expansion (#213)

Owner approved an exception to feature freeze: comprehensive MCP coverage, developer gateway, browser/native recording and replay, AI-proposed tested API/MCP generation. See [mandatory acceptance criteria](mcp-stable-release.md). Stable release remains blocked until runtime inventory, reviewed coverage evidence and physical acceptance are complete. Source-candidate inventory and proposal schema do not establish runtime coverage.
