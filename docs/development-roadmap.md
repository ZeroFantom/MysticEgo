# Дорожная карта MysticEgo

Для текущей работы сначала откройте [план платформы](platform-readiness.md). В нём собраны зависимости и сценарии приёмки. Состояние исполнения и результаты конкретных испытаний ведутся в задачах ниже. Для тестовой установки пользуйтесь [инструкцией в README](../README.md#установка).

## Очерёдность работ

1. Сверить операции REST и MCP каждого хоста с правами роли, проверить SignalR, Long Polling и восстановление связи. Блокер стабильного выпуска — #213.
2. Провести развёртывание с чистой машины и проверить журналы этапов, резервное копирование, миграцию и восстановление после отказа.
3. Пройти сквозные сценарии на физических клиентах: Windows и Linux Desktop, Android, локальный и облачный ИИ, VRM, стриминг и генерация сцены разлома.
4. После приёмки платформы подключать игровой сценарий Ether and Chaos. Для будущих пользовательских сервисов зафиксированы отдельные критерии.

## Задачи по направлениям

| Направление | Задачи |
| --- | --- |
| Контракты и управление | [#213](https://github.com/ZeroFantom/MysticEgo/issues/213) · [#316](https://github.com/ZeroFantom/MysticEgo/issues/316) · [#88](https://github.com/ZeroFantom/MysticEgo/issues/88) · [#91](https://github.com/ZeroFantom/MysticEgo/issues/91) · [#48](https://github.com/ZeroFantom/MysticEgo/issues/48) |
| Приёмка инфраструктуры и релиза | [#318](https://github.com/ZeroFantom/MysticEgo/issues/318) · [#89](https://github.com/ZeroFantom/MysticEgo/issues/89) · [#28](https://github.com/ZeroFantom/MysticEgo/issues/28) · [#65](https://github.com/ZeroFantom/MysticEgo/issues/65) · [#47](https://github.com/ZeroFantom/MysticEgo/issues/47) · [#39](https://github.com/ZeroFantom/MysticEgo/issues/39) · [#41](https://github.com/ZeroFantom/MysticEgo/issues/41) · [#93](https://github.com/ZeroFantom/MysticEgo/issues/93) · [#94](https://github.com/ZeroFantom/MysticEgo/issues/94) · [#100](https://github.com/ZeroFantom/MysticEgo/issues/100) · [#104](https://github.com/ZeroFantom/MysticEgo/issues/104) · [#128](https://github.com/ZeroFantom/MysticEgo/issues/128) · [#278](https://github.com/ZeroFantom/MysticEgo/issues/278) |
| Аккаунты и права | [#31](https://github.com/ZeroFantom/MysticEgo/issues/31) · [#90](https://github.com/ZeroFantom/MysticEgo/issues/90) · [#203](https://github.com/ZeroFantom/MysticEgo/issues/203) · [#204](https://github.com/ZeroFantom/MysticEgo/issues/204) · [#205](https://github.com/ZeroFantom/MysticEgo/issues/205) · [#206](https://github.com/ZeroFantom/MysticEgo/issues/206) · [#207](https://github.com/ZeroFantom/MysticEgo/issues/207) · [#208](https://github.com/ZeroFantom/MysticEgo/issues/208) · [#210](https://github.com/ZeroFantom/MysticEgo/issues/210) |
| Панели, клиенты и публичные страницы | [#99](https://github.com/ZeroFantom/MysticEgo/issues/99) · [#106](https://github.com/ZeroFantom/MysticEgo/issues/106) · [#130](https://github.com/ZeroFantom/MysticEgo/issues/130) · [#179](https://github.com/ZeroFantom/MysticEgo/issues/179) · [#102](https://github.com/ZeroFantom/MysticEgo/issues/102) |
| Модели, звук, видео и разломы | [#40](https://github.com/ZeroFantom/MysticEgo/issues/40) · [#43](https://github.com/ZeroFantom/MysticEgo/issues/43) · [#37](https://github.com/ZeroFantom/MysticEgo/issues/37) · [#42](https://github.com/ZeroFantom/MysticEgo/issues/42) · [#38](https://github.com/ZeroFantom/MysticEgo/issues/38) · [#180](https://github.com/ZeroFantom/MysticEgo/issues/180) · [#182](https://github.com/ZeroFantom/MysticEgo/issues/182) · [#183](https://github.com/ZeroFantom/MysticEgo/issues/183) · [#317](https://github.com/ZeroFantom/MysticEgo/issues/317) |
| Пилот и экономика | [#30](https://github.com/ZeroFantom/MysticEgo/issues/30) · [#32](https://github.com/ZeroFantom/MysticEgo/issues/32) · [#181](https://github.com/ZeroFantom/MysticEgo/issues/181) |
| Пользовательские сервисы и игровая интеграция | [#320](https://github.com/ZeroFantom/MysticEgo/issues/320) · [#321](https://github.com/ZeroFantom/MysticEgo/issues/321) · [#323](https://github.com/ZeroFantom/MysticEgo/issues/323) · [#118](https://github.com/ZeroFantom/MysticEgo/issues/118) · [#184](https://github.com/ZeroFantom/MysticEgo/issues/184) |

## Инженерные требования

Контроллеры API и MCP используют общие прикладные сервисы. Доменные правила и хранилища отделены интерфейсами. XML-комментарии описывают поведение и границы доверия. Для операций обязательны проверка личности и области полномочий, ограниченный тайм-аут, отмена и журнал изменений. Решения об оптимизации опираются на измерения. Целевые среды нативной автоматизации исторической итерации — Windows и Linux X11. Платные ресурсы провайдера выделяются по решению владельца.

Выпуск требует сборки .NET и веб-клиента, проверок базовых сценариев и интеграций, испытаний Desktop на Windows/X11, миграции и возврата БД, изоляции доступа и измерений под нагрузкой на стенде. У каждой проверки должны быть версия и среда. Включайте в выпуск независимо проверенные изменения.

## Исторический срез на 27 ноября 2026 года

| Направление | На тот момент | Проверка или следующая работа |
| --- | --- | --- |
| Обновления Desktop | Объединены #86 и #87 | Выпустить пакеты, проверить установленное приложение и перезапуск на Windows и Linux. |
| Восстановление Orchestra | Объединён #85 | Испытать на VPS с копиями и совместимыми схемами БД. |
| Навигация через MCP | В #71 прошли 11 из 11 процессов CI | Проверить взаимодействие и права на устройствах. |
| Реквизиты Auth | #73 прошёл CI | Проверка скомпрометированных паролей, MFA, ключи доступа и ротация ключей. |
| Защита трафика | #74 прошёл CI | WAF и L3/L4 провайдера, общие лимиты кластера, допуск сообщений хаба. |
| Браузерные сеансы | В #75 прошли 11 из 11 процессов CI | HTTPS с cookie, CSP/XSS, повторы в семействе сеансов, интеграционные тесты. |
| Нагрузка и резервы | #75, 11 из 11 проверок | Замеры GPU/VRAM, токенов в секунду и задержки, реестр моделей по узлам, сохранение истории и фактические расходы. |
| Резерв Timeweb | #75 добавил запуск подготовленного резерва | Учёт бюджета, выделение VPS, проверка готовности и переключение с изоляцией прежнего узла. |
| Отказоустойчивость Orchestra | Проектирование | Общие транзакционные реестры, очереди, репликация, SignalR, изоляция прежнего ведущего, балансировщик, проверка переключения. |
| Независимый анализатор | Объединён #75 | Независимые метрики основного узла, история, стоимость сбора и отдельный домен отказа. |
| Управление интерфейсом через MCP | Эксперимент в #72 | Windows/X11, нативные разрешения, изоляция указателя и фокуса. |
| Настройки KDE Plasma и Windows | Эксперимент в #72 | Проверить нативные операции, настройки каждой панели и управление рабочим столом. |
| VRM, речь и генерация | #72 прошёл CI | Проверить переход между клиентами, анимацию, артикуляцию и провайдеров генерации. |
| Языки и шрифты | Частичное покрытие в #72 | Английский по умолчанию, китайский, корейский и русский, лицензии шрифтов и все приложения Desktop. |
| Разрешения аккаунта | Эксперимент в #72 | Версии согласий, разрешение на устройстве для нативных операций, отзыв для подключений и прежних токенов. |
| Студия, разработчик и лицензия | Публичные страницы и документы в main | Проверить принятие действующей редакции и переводы. |
| Профиль и чат | Описаны в основной документации | Испытать голос, расшифровку, правки, ответы, пересылку и состояние профиля между клиентами. |
| Рабочее пространство разработки | В #76 и #77 добавлены выбор категории и сверка владельца | Проверить GitHub на стенде, уведомления, учётные записи разработчиков и распределённые блокировки. |

В объединённом [PR #72](https://github.com/ZeroFantom/MysticEgo/pull/72) прошли 14 из 14 процессов CI и 264 из 264 браузерных проверок. Изменения интерфейса сохраняли локальные настройки аккаунта при частичном ответе Auth. Браузерные проверки использовали имитацию сохранённых предпочтений. Физические устройства и рабочая среда требуют отдельных испытаний.

## Последующие проверки R3.2.41 и R3.2.42

- [x] [#92](https://github.com/ZeroFantom/MysticEgo/issues/92) — задача локализации и синхронизации оформления закрыта как выполненная. Проверка на устройствах продолжается в #106 и #130.
- [ ] #102 — внешняя HTTPS-карточка Telegram/VK после установки, включая `/share` и встроенный Audit.
- [ ] #94 и #40 — фактическая расшифровка речи и диагностика отказа LM Studio.
- [ ] #99 — персональный ассистент, виджеты и сценарии.
- [ ] #100 — полный сброс на одноразовом VPS.
- [ ] #104 — реальное SSH-подключение, обновление и запуск Desktop на Windows и Linux.
- [ ] #106 — переключение языка и MCP с подтверждением на реальном устройстве.
