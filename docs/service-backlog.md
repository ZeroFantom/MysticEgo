# Сервисы MysticEgo и порядок проверки

[Дорожная карта](development-roadmap.md) · [Общий план сервисов](https://github.com/ZeroFantom/MysticEgo/issues/323) · [Личное пространство ассистента](https://github.com/ZeroFantom/MysticEgo/issues/99) · [Правила работы с ветками](branch-policy.md)

## С чего начинаем

На 28 декабря 2026 года первый пользовательский сценарий P1 — **память Audit**. Владелец спрашивает, когда и где запланирована встреча. Audit показывает строки из двух заметок. Владелец видит, на чём основан ответ, и может проверить его, даже когда модель недоступна.

Обязательные проверки P0 идут параллельно. Полноту прав REST и MCP отслеживают [#213](https://github.com/ZeroFantom/MysticEgo/issues/213) и [#316](https://github.com/ZeroFantom/MysticEgo/issues/316), развёртывание с чистой машины и восстановление — [#318](https://github.com/ZeroFantom/MysticEgo/issues/318) и [#65](https://github.com/ZeroFantom/MysticEgo/issues/65). Результаты испытаний установщиков относятся к [#128](https://github.com/ZeroFantom/MysticEgo/issues/128). Пилот памяти не меняет условий выпуска.

## P1 · Память и ответы с источниками

[Задача направления](https://github.com/ZeroFantom/MysticEgo/issues/363) · [Спецификация K0–K6](knowledge-atlas-human-observatory.md) · [Инструкция для пилота](https://github.com/ZeroFantom/MysticEgo/blob/development/assistant/docs/audit-knowledge.md)

| Порядок | Что проверяем | Когда этап можно принять |
| --- | --- | --- |
| 1. Источник | [Локальная папка Markdown и Obsidian](https://github.com/ZeroFantom/MysticEgo/issues/364) | Владелец явно выбирает папку. Видны путь внутри папки, строка и цитата. После отключения источника и смены аккаунта данные исчезают. |
| 2. Модель | [LM Studio](https://github.com/ZeroFantom/MysticEgo/issues/365) и [готовность модели](https://github.com/ZeroFantom/MysticEgo/issues/40) | Модель получает вопрос и до трёх показанных фрагментов после отдельного нажатия. На контрольных вопросах человек сверяет цитаты и смысл ответа. После правки заметки требуется новая проверка источников. |
| Параллельно | [Границы доступа](https://github.com/ZeroFantom/MysticEgo/issues/369) | Проверены владелец, другое личное устройство, посторонний аккаунт и роли клуба. Чтение, запись, экспорт, синхронизация и отправка модели имеют отдельные права. Отзыв останавливает начатую операцию. |
| 3. Переносимость | [Граф, YAML, Canvas и версии](https://github.com/ZeroFantom/MysticEgo/issues/366) | Импорт и повторный экспорт в новую папку сохраняют материал и связи. Неоднозначные ссылки видны пользователю. Исходники остаются целыми. |
| 4. Поиск по смыслу | [Локальный семантический поиск и RAG](https://github.com/ZeroFantom/MysticEgo/issues/367) | Вопрос без точных совпадений находит нужный фрагмент. Различимы факт, противоречие и отсутствие ответа. После удаления источник исчезает из индекса. |
| 5. Долгая память | [Решения из диалогов](https://github.com/ZeroFantom/MysticEgo/issues/368) | Пользователь видит, что предлагается запомнить, подтверждает или исправляет запись, задаёт срок и может удалить её вместе с производными данными. |
| 6. Свои устройства | [Синхронизация с Android](https://github.com/ZeroFantom/MysticEgo/issues/372) и [автономная связь](https://github.com/ZeroFantom/MysticEgo/issues/321) | Проверить две копии без сети, конфликт версий, удаление и отзыв устройства. Для облачной копии требуется [хранилище](https://github.com/ZeroFantom/MysticEgo/issues/371). |
| Отдельное включение | [Облачная модель](https://github.com/ZeroFantom/MysticEgo/issues/370) | Перед отправкой доступны предпросмотр, поставщик и оценка цены. Отключение локальной модели не разрешает отправку в облако. |

**Что уже можно проверить в разработке.** [Ядро и тесты в #334](https://github.com/ZeroFantom/MysticEgo/pull/334) подключены к разделу «Диалог» [в #339](https://github.com/ZeroFantom/MysticEgo/pull/339). В AuditDesktop пилот включается при запуске через `MYSTICEGO_AUDIT_KNOWLEDGE=1`. Доступны поиск по словам и [сравнение по смыслу](https://github.com/ZeroFantom/MysticEgo/issues/367#issuecomment-8150644966) с отдельным подтверждением. Индекс выбранной папки живёт в памяти процесса в пределах личной сессии. Проверка номеров источников не гарантирует, что модель верно пересказала текст.

[Журнал решений](https://github.com/ZeroFantom/MysticEgo/issues/368#issuecomment-8151804414) хранится отдельно от индекса. После подтверждения записи AuditDesktop сохраняет её на ПК в зашифрованном виде. При первом сохранении приложение сверяет автора и время сообщения с историей Orchestra. Содержимое правки остаётся на устройстве. Журнал пока не передаётся модели, не записывается в Obsidian и не публикуется через REST или MCP.

## P2 · Первый собственный эфир

[Сценарий от OBS до двух зрителей](https://github.com/ZeroFantom/MysticEgo/issues/373) проверяется отдельно от [комнат LiveKit](https://github.com/ZeroFantom/MysticEgo/issues/180) и [прозрачной сцены OBS](https://github.com/ZeroFantom/MysticEgo/issues/183). Критерий первого результата — автор начинает эфир, два зрителя видят одну трансляцию, после обрыва восстанавливается просмотр, а завершение эфира отзывает доступ.

1. [CloudDesk и MediaMTX](https://github.com/ZeroFantom/MysticEgo/issues/374) поднимают тестовый узел с TLS, разными правами для публикации и просмотра, ограничениями трафика и проверкой остановки ресурсов.
2. [Канал автора в Audit](https://github.com/ZeroFantom/MysticEgo/issues/375) показывает подтверждённое состояние эфира. Проверяем задержку, повторное подключение, модерацию и истечение ссылки.
3. [Архив и клипы](https://github.com/ZeroFantom/MysticEgo/issues/376) требуют согласия на запись, срока хранения и работы с хранилищем. [Мультистрим](https://github.com/ZeroFantom/MysticEgo/issues/377) проверяется отдельно для Twitch и YouTube Live. Сбой внешней площадки не должен прерывать собственный эфир.
4. [ИИ-соведущий, VRM и награды](https://github.com/ZeroFantom/MysticEgo/issues/378) работают только с разрешённым контекстом эфира. Личная папка заметок по умолчанию недоступна. Проверяем отключение соведущего и повторную доставку события без двойного начисления.

## P2 · Сервисы для пользователя

| Задачи | Первый результат |
| --- | --- |
| [Хранилище](https://github.com/ZeroFantom/MysticEgo/issues/371) → [музыка](https://github.com/ZeroFantom/MysticEgo/issues/379) → [виджеты Windows и KDE Plasma](https://github.com/ZeroFantom/MysticEgo/issues/380) | Автор указывает лицензию, слушатель открывает разрешённую копию без сети. Синхронная пауза работает между устройствами. Отзыв разрешения учитывается при синхронизации. |
| [Привязка карты и пакеты Audit](https://github.com/ZeroFantom/MysticEgo/issues/386) | На форме банка в тестовой среде пройти подтверждение. После повторного уведомления пакет начисляется один раз. До денежных операций обязательны [проверка личности](https://github.com/ZeroFantom/MysticEgo/issues/204) и [реестр заказов](https://github.com/ZeroFantom/MysticEgo/issues/181). |
| [Spatial Rift](https://github.com/ZeroFantom/MysticEgo/issues/388) | Гость входит по временному приглашению, теряет доступ при истечении срока и возвращается в личное пространство. Зависимости охватывают [сцену](https://github.com/ZeroFantom/MysticEgo/issues/317), [связь](https://github.com/ZeroFantom/MysticEgo/issues/180) и [сессии](https://github.com/ZeroFantom/MysticEgo/issues/90). |

## P3 · Личные данные, устройства и исследования

| Направление | Как проверить результат |
| --- | --- |
| [Atlas](https://github.com/ZeroFantom/MysticEgo/issues/381) | Карта и библиотека дают датированный ответ с первоисточником и отметкой об устаревших данных в автономном режиме. |
| [Observatory](https://github.com/ZeroFantom/MysticEgo/issues/382) → [периферия](https://github.com/ZeroFantom/MysticEgo/issues/389) | Повторить измерение с ограничением трафика. Отдельно воспроизвести сбой мыши на тестовом профиле и сравнить с контрольным устройством. |
| [Human Core](https://github.com/ZeroFantom/MysticEgo/issues/383) и [нейроинтерфейсы](https://github.com/ZeroFantom/MysticEgo/issues/328) | Пользователь включает каждый источник отдельно. Пауза, исправление и удаление отражаются в отчёте. Эксперименты с датчиками требуют отдельного решения. |
| [Рабочее пространство](https://github.com/ZeroFantom/MysticEgo/issues/384), [исследования рабочего стола](https://github.com/ZeroFantom/MysticEgo/issues/331) и [профили браузеров](https://github.com/ZeroFantom/MysticEgo/issues/320) | Предпросмотр восстановления учитывает другой монитор, масштаб и удалённые приложения. Изменения обратимы. |
| [Финансы](https://github.com/ZeroFantom/MysticEgo/issues/385) и [банковские API](https://github.com/ZeroFantom/MysticEgo/issues/329) | Проверить разбор синтетической выписки, исправление категории и удаление истории. Данные не дают права выполнять платежи. |
| [Аналитика игр](https://github.com/ZeroFantom/MysticEgo/issues/387) и [совместимость с античитами](https://github.com/ZeroFantom/MysticEgo/issues/390) | Проверить длительность сессии, пропуски метрик и штатное восстановление запуска. При запрете или неизвестной совместимости функции сбора отключены. |

Для [медиа](https://github.com/ZeroFantom/MysticEgo/issues/327), [монетизации](https://github.com/ZeroFantom/MysticEgo/issues/330) и [обзора исследований](https://github.com/ZeroFantom/MysticEgo/issues/332) сохраняются существующие задачи. [Ether and Chaos](https://github.com/ZeroFantom/MysticEgo/issues/184) следует за приёмкой платформы.

## Как фиксировать готовность

Для каждой задачи указываем версию кода, клиент, среду, воспроизводимые шаги и результат. В отчёте различаем тестовые данные, запуск установленного приложения и проверку с реальным поставщиком. В GitHub отправляем только обезличенные результаты. Физические проверки назначаются через [очередь](AGENT_PROTOCOL.md) и [#326](https://github.com/ZeroFantom/MysticEgo/issues/326).
