# Матрица автоматических тестов и приёмки
Статус: утверждённые требования к разработке тестов; сценарии ниже не означают, что исполняемые тесты уже написаны. Владелец infrastructure, clients и core-security; реализация проверок каждой функции в её постоянной ветке.

## Слои тестирования
- Unit: детерминированные доменные политики, нормализация hardware snapshot, планировщик с fake clock, сравнение конфигурации, redaction, schema validation, классификация отказов.
- Contract: версии manifest и API, device scope/ACL, совместимость старого клиента и сервера, идемпотентность, bounded payload, неизвестные feature IDs, запрет утечки секретов.
- Integration: временные SQLite/PostgreSQL, mock HTTP/провайдеры, реальные процессы на изолированных runners, logout/revocation, очередь, retries, update migration; никакой production мутации.
- UI: Web Orchestra/Audit, Android, Desktop, CloudDesk, Plasma, OBS по применимости; клавиатура, доступность, RU/EN/ZH/KO, масштаб 200%, offline/degraded/blocked.
- End-to-end: изолированный VPS, реальные Windows/Linux X11/KDE и Android, два игровых аккаунта, отдельный SFU, OBS, provider sandbox с разрешением; отдельная доказательная приёмка.
- Runtime self-test: безопасный smoke на пользовательском устройстве, без destructive/paid/private/external side effects. Неприменимые и недоступные проверки маркируются, не считаются pass.

## Именованные обязательные сценарии (будущие test IDs)

| ID | Сценарий | Ожидаемое поведение |
|---|---|---|
| D01 | Первый login, fresh install | Полный baseline после disclosure/authorization; отчёт привязан к устройству |
| D02 | Повторный login, та же установка | Без дублирования baseline и регистрации; catch-up если просрочен |
| D03 | Fake clock 7 дней, сон/перезапуск/изменение времени | Один плановый run, UTC, dedup, jitter, catch-up |
| D04 | Android process killed/Doze/offline | WorkManager допустимая отсрочка, следующий запуск догоняет |
| D05 | CPU/GPU/RAM/диск устойчиво изменён | Повтор полного baseline, уведомление и changedCategories |
| D06 | Свободное место/загрузка/USB кратковременно меняются | Нет ложного hardware-change; debounce и 2 стабильных снимка |
| D07 | Новая установка, другой аккаунт, общее устройство | Новое server ID, изоляция отчётов, уведомление и отзыв |
| D08 | Нет аппаратного API/разрешения | unknown/blocked/not-applicable, без выдуманных данных |
| D09 | Нет сети, таймаут, 429 Retry-After, 5xx | bounded encrypted queue, backoff+jitter, доставка после восстановления |
| D10 | ACK потерян, дублированный reportId | Идемпотентный успех, конфликт содержимого отклонён |
| D11 | Logout/revoke во время задания/отправки | Отмена, сервер отклоняет отозванный scope, очередь аккаунта удалена |
| D12 | Другой owner/device ID, replay, поддельный token | 401/403, нет cross-account leakage; owner derived server-side |
| D13 | Слишком большой/глубокий JSON, неизвестные метрики | 4xx, rate limit, bounded resource use |
| D14 | Пароли/токены/PII в исключениях и URL | Redaction до хранения и отправки, тесты canary secrets |
| D15 | Sink/DB недоступны, диск заполнен | Деградация без блокировки приложения, bounded logs/queue |
| D16 | Обновление клиента, старый сервер/manifest | Совместимость или явный degraded; affected checks, никакой fake pass |
| D17 | Проверка функций с побочными эффектами | Моки/dry-run; нет реального платежа, звонка, ввода, удаления, сброса |
| D18 | Отказ в camera/mic/analytics consent | Нет capture или лишней отправки, безопасная деградация |
| D19 | Батарея низкая/трафик metered, отмена | Respect OS limits, ограниченный ресурс, частичный отчёт |
| D20 | Сервер last seen/stale/fail/offline | Различимые статусы, агрегаты по app/build/platform, без ложного fail |
| D21 | Retention/export/delete и operator ACL | Ограниченный доступ, audit, удаление по утверждённой политике |
| D22 | Manifest новая функция без проверки | CI fails; документированное N/A требует обоснования |
| B01 | Linux --check/--plan без sudo | Read-only, точные отсутствующие зависимости |
| B02 | --apply с подтверждением, повтор и обрыв | Signed packages, idempotent resume, bounded retries, сохранение данных |
| B03 | Неподдерживаемый distro/архитектура/версия | Явный отказ и инструкция, не повреждать систему |
| B04 | Windows UAC denied, runtime installed, bad signature | Безопасный отказ/skip, не запускать неподписанное |
| B05 | Android API/ABI/APK signature/permissions | Проверка совместимости, без root и чужого APK |
| K01 | Linux без Plasma | Предложение установки, отказ оставляет приложение работоспособным |
| K02 | Plasma install accepted | Подходящие пакеты, нет удаления текущей DE или изменения default session без согласия |
| K03 | Plasma widget install/config/reinstall | Только свои компоненты, idempotent, rollback, не дублировать виджеты |
| K04 | Plasma X11/Wayland, broker permissions | Scoped auth, нет токенов в QML, Wayland не получает нативный ввод |
| K05 | Plasma logout/revoke/offline/restart | Прекращение private data, stale UI, повтор подключения |
| L01 | Каждый service/feature lifecycle | correlated start/result/failure/cancel/degraded; coverage registry |
| L02 | Logs rotation/retention/backpressure | Quota, bounded disk, безопасная деградация |
| L03 | Traces API→service→DB/external | Один correlation ID, безопасные labels, нет body/secrets |
| L04 | Server readiness/liveness/dependency failure | Реальные состояния, public health без private data |
| L05 | Alerts and aggregate cardinality | Dedup, ограниченные labels, no raw cross-user data |

## Релизные проверки
R3.3 — auth/ACL/migration security; R3.4 — B01–B05, K01–K05 и hardware detection foundation; R3.5 — assistant/social fixtures; R3.6 — sandbox finance/VRM/OBS; R3.7 — world two users/design matrix; R3.8 — D01–D22, L01–L05 и все platform tests; R3.9 — failure injection, regression, performance, update/rollback. RC: минимум два недельных цикла на пилотных устройствах, реальные proof logs без персональных данных, отсутствие обязательных unknown/block/fail. Не считать тесты с mock доказательством работы реального железа. Stable: owner approval, signed packages, tested restore, no unresolved critical/high blocking bugs.

## Артефакты
JUnit/TRX/JSON результаты CI, coverage по feature/service/platform, anonymized device self-test sample, версии/commit SHA, время, fixture IDs, reason codes, screenshots где применимо. Каждый тест связан с Issue, постоянной веткой, критерием приёмки и gate. Не загружать секреты или пользовательские логи в публичный CI. CI workflow должен быть проверен на постоянных ветках и PR; при необходимости добавить triggers без новых временных веток.
