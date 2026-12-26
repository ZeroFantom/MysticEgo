# Состояние выпуска на 6 декабря 2026 года

Рабочий снимок main — `0225ced4b31ceb27d82513de54018ecf0d5e8293`. Последний опубликованный предварительный релиз — [BETA7 R3.2.48](https://github.com/ZeroFantom/MysticEgo/releases/tag/v1.0.0-beta.7-r3.2.48). История изменений хранится в [заметках выпусков](releases/). Проект студии указывает на этот репозиторий в [профиле DarkLie-Zero](https://github.com/DarkLie-Zero/.github/blob/main/profile/README.md).

## Ближайший предварительный выпуск R3.2.49

- Подписанный [Android-кандидат](https://github.com/ZeroFantom/MysticEgo/actions/runs/47604092293) соответствует снимку main, versionCode 5. Проверены SHA-256 архива и APK, COMMIT.txt и версия. Физическая приёмка ожидается в [#326](https://github.com/ZeroFantom/MysticEgo/issues/326).
- Последний [полный кандидат](https://github.com/ZeroFantom/MysticEgo/actions/runs/47538738554) собран для `de034ccba7c22bb2b7643eeb6141c0fe01fc1e40`. Нужны полный комплект на согласованном SHA, результаты устройства, проверки объёма [#128](https://github.com/ZeroFantom/MysticEgo/issues/128) и решение о распространении. Используйте [контрольный список и порядок публикации](releases/r3249-publish-runbook.md).
- Проверка [доверенного Android-кэша](https://github.com/ZeroFantom/MysticEgo/actions/runs/47604053923) остановилась на базе контрольных сумм. Проверка и утверждение базы ведутся в [#278](https://github.com/ZeroFantom/MysticEgo/issues/278).

## Стабильный выпуск

На проверенном SHA сканер MCP нашёл 900 кандидатов и одну рассмотренную операцию. Отсутствуют доказательства по 12 поверхностям и 10 доменам. Строгий режим ASVS оставляет 3 013 записей открытыми, семь с частичными доказательствами. Числа описывают полноту приёмки. Очередность — инвентаризация реальных REST/MCP/SignalR по ролям, чистая установка и восстановление, затем физические клиенты и AI. [План приёмки](platform-readiness.md) · [Блокер #213](https://github.com/ZeroFantom/MysticEgo/issues/213) · [Транспорт #316](https://github.com/ZeroFantom/MysticEgo/issues/316) · [Безопасность](security/core-security-acceptance.md)

PR #212 уже объединён. При использовании исторических отчётов сверяйте статус с GitHub. В [PR #334](https://github.com/ZeroFantom/MysticEgo/pull/334) добавлена проверка фактического каталога четырёх Electron-хостов с доступным и отсутствующим модулем обновлений. Она покрывает только эту часть #316.
