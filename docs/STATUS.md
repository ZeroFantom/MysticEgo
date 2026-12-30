# Состояние выпуска на 30 декабря 2026 года

Рабочий снимок main — `0225ced4b31ceb27d82513de54018ecf0d5e8293`. Последний опубликованный предварительный релиз — [BETA7 R3.2.48](https://github.com/ZeroFantom/MysticEgo/releases/tag/v1.0.0-beta.7-r3.2.48). История изменений хранится в [заметках выпусков](releases/). Проект студии указывает на этот репозиторий в [профиле DarkLie-Zero](https://github.com/DarkLie-Zero/.github/blob/main/profile/README.md).

## Что проверяем сейчас

[Порядок работ](development-order.md) учитывает 94 открытые задачи и 29 PR. Разделяйте опубликованный пакет, рабочую ветку и результаты на конкретном устройстве. После изменения состава веток перечитайте [очередь LOCAL](https://github.com/ZeroFantom/MysticEgo/issues/326) и сверьтесь с GitHub.

- **Доступ.** [Проверка фактических контрактов Auth](../tests/AuthSmoke/README.md) на `36b90a81` сверяет 131 HTTP-операцию в базовом профиле и 145 с пилотами, включая базовые. В двух каталогах MCP проверены восемь схем и отказ после отзыва. В [#361](https://github.com/ZeroFantom/MysticEgo/pull/361) исправлена зависимость и [добавлены проверки личного чата](https://github.com/ZeroFantom/MysticEgo/commit/810b22de297680f656913273b29d727acd75c4ea) после генерации. Для общей приёмки нужны остальные хосты, вызовы инструментов и события.
- **Global.** [Сценарий двух площадок](https://github.com/ZeroFantom/MysticEgo/issues/398) объединяет проверку отчётов в #339 и отдельного контракта статуса в #324. Следующая проверка — отзыв назначения при обрыве связи.
- **Audit.** В [#339](https://github.com/ZeroFantom/MysticEgo/pull/339) личная память доступна после входа. На [Kubuntu](https://github.com/ZeroFantom/MysticEgo/issues/365#issuecomment-8150188474) проверен локальный ответ. Вопросы без подходящих источников, перезапуск, Obsidian и [совместимость версий окна и установщика](https://github.com/ZeroFantom/MysticEgo/issues/397) проверяются отдельно.
- **Эфиры.** [Первый локальный прогон](https://github.com/ZeroFantom/MysticEgo/tree/2ee326e6b5b829557ceac89d11d8e66be3722d89/deploy/media) проверяет синтетический источник и два проигрывателя. Облачный тракт из OBS и второй сети остаётся в [#373](https://github.com/ZeroFantom/MysticEgo/issues/373).

## Ближайший предварительный выпуск R3.2.49

- Подписанный [Android-кандидат](https://github.com/ZeroFantom/MysticEgo/actions/runs/47604092293) соответствует снимку main, versionCode 5. Проверены SHA-256 архива и APK, COMMIT.txt и версия. Физическая приёмка ожидается в [#326](https://github.com/ZeroFantom/MysticEgo/issues/326).
- Последний [полный кандидат](https://github.com/ZeroFantom/MysticEgo/actions/runs/47538738554) собран для `de034ccba7c22bb2b7643eeb6141c0fe01fc1e40`. Нужны полный комплект на согласованном SHA, результаты устройства, проверки объёма [#128](https://github.com/ZeroFantom/MysticEgo/issues/128) и решение о распространении. Используйте [контрольный список и порядок публикации](releases/r3249-publish-runbook.md).
- Проверка [доверенного Android-кэша](https://github.com/ZeroFantom/MysticEgo/actions/runs/47604053923) остановилась на базе контрольных сумм. Проверка и утверждение базы ведутся в [#278](https://github.com/ZeroFantom/MysticEgo/issues/278).

## Стабильный выпуск

В исходном замере от 6 декабря сканер MCP нашёл 900 кандидатов и одну рассмотренную операцию. Отсутствуют доказательства по 12 поверхностям и 10 доменам. Строгий режим ASVS оставляет 3 013 записей открытыми, семь с частичными доказательствами. Числа описывают полноту приёмки. Очередность — инвентаризация реальных REST/MCP/SignalR по ролям, чистая установка и восстановление, затем физические клиенты и AI. [План приёмки](platform-readiness.md) · [Блокер #213](https://github.com/ZeroFantom/MysticEgo/issues/213) · [Транспорт #316](https://github.com/ZeroFantom/MysticEgo/issues/316) · [Безопасность](security/core-security-acceptance.md)

PR #212 уже объединён. При использовании исторических отчётов сверяйте статус с GitHub. В [PR #334](https://github.com/ZeroFantom/MysticEgo/pull/334) добавлена проверка фактического каталога четырёх Electron-хостов с доступным и отсутствующим модулем обновлений. Она покрывает только эту часть #316.
