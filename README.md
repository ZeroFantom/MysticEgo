<div align="center">

<a href="https://orchestra.isdarkline.ru/">
  <img src="frontend/scripts/social-art/orchestra.png" alt="MysticEgo Orchestra — лунный пейзаж в фиолетовой палитре" width="100%">
</a>

# MYSTICEGO

**Экосистема инфраструктуры, персональных ИИ-ассистентов и развивающегося мира Ether and Chaos**

Организации · Площадки · Рабочие станции · Mobile · DarkIdentity · VRM Presence

[**Скачать приложения**](https://orchestra.isdarkline.ru/desktop-downloads) · [Релизы GitHub](https://github.com/ZeroFantom/MysticEgo/releases) · [Открыть Orchestra](https://orchestra.isdarkline.ru/) · [Студия](https://orchestra.isdarkline.ru/studio) · [Разработчик](https://orchestra.isdarkline.ru/developer)

<sub>C# / .NET 10   •   TypeScript / React   •   Electron   •   Windows / Linux / предварительная версия Android</sub>

[Возможности](#возможности) · [Архитектура](#архитектура) · [Полная концепция](docs/architecture.md) · [Сценарии](docs/architecture-examples.md) · [Установка](#установка) · [Разработка](#разработка)

</div>

---

## Приоритеты платформы

Сначала проверяем охват REST, MCP и событий по ролям, затем развёртывание с чистой машины и восстановление после отказа. Следующие этапы охватывают ИИ, VRM, стриминг и генерацию сцен для разломов. Игровая интеграция завершает эту последовательность. [План, исходные реализации и критерии приёмки](docs/platform-readiness.md)

## Перед развёртыванием

Ветка приёмки синхронизируется с текущим кодом. Стабильный выпуск зависит от проверки хранилища Auth, строгого MCP, ASVS, подписанных пакетов и физических клиентов. Локальный стенд подтверждает запуск шести служб и доступность панелей. Посмотрите [состояние приёмки](docs/core-security-status.md) и [порядок репетиции перехода Auth](docs/auth-storage-cutover.md).

## Возможности

Для администратора MysticEgo начинается с рабочей станции. Агент сообщает о состоянии компьютера, локальный узел объединяет станции площадки, а Orchestra помогает развернуть и обслуживать всю систему.

У участника свой вход через Audit. Там находятся профиль, коллектив, ассистент и доступ к игровому миру. В Ether and Chaos сервер связывает действия игроков с заданиями, расписаниями жителей и летописью.

[Презентация игры](https://orchestra.isdarkline.ru/game) · [Финансирование разработки](https://orchestra.isdarkline.ru/finance) · [Инвесторам и партнёрам](https://orchestra.isdarkline.ru/investors)

![Художественный концепт Ether and Chaos. Путник у дороги между мирами](frontend/packages/ui/src/pages/media/ether-causeway.webp)

| Компонент | Для чего он нужен |
| --- | --- |
| **Orchestra** | Центральная панель узлов, диагностики, развёртывания, обслуживания и пространства разработчиков. |
| **Global** | Управление организацией, площадками, станциями и группами доступа. |
| **Local и Agent** | Local выдаёт профиль станции. Agent исполняет разрешённые команды и сообщает о её состоянии. |
| **Audit** | Профиль, коллектив, голосовые сообщения, VRM-аватары, ассистент и путешествие души. |
| **CloudDesk** | Развёртывание и обслуживание Orchestra, журнал этапов, запуск подтверждённых локальных скриптов через SSH и локальный режим разработки. |
| **MysticEgo Mobile и Telegram Mini App** | Текущий Android Preview использует HTTPS-панели. Цель — полноценный доверенный персональный узел с ключами, NFC, VRM и управлением устройствами. Mini App открывает профиль души и состояние мира при настроенной интеграции. |

В боковом меню разделы раскрываются по одному. В узких окнах действия переносятся на новую строку. Тема, палитра, язык и шрифт доступны в «Настройках». Тема применяется сразу, а на страницах студии отдельно затухает исходный фон. Интерфейс учитывает системное уменьшение движения.

Игровая симуляция охватывает NPC с памятью и расписаниями, задания, события, летопись и эпохи. Для включения игровых сценариев настройте провайдеров, топологию и разрешения. [Ether and Chaos](docs/spiritual-connection.md) · [Мессенджеры](docs/messenger-experiences.md) · [Привязка GitHub, Google, Telegram и VK](docs/external-identity.md) · [Мобильный клиент](mobile/android/README.md)

## Архитектура

**[Единая продуктовая спецификация MysticEgo](docs/mysticego-product-specification.md)** — федерация, Mobile, телефон, идентичность, приватность, связь, Пространственные разломы, Параллельные измерения, VRM-сцены и критерии приёмки. Целевые требования и текущие ограничения разделены.

**[Полная целевая архитектура](docs/architecture.md)** · **[Примеры взаимодействия и испытаний](docs/architecture-examples.md)** · [CloudDesk: временные стенды](docs/clouddesk-test-labs.md) · [Фактическая карта исходников](docs/project-map.md)

### Куда развивается платформа

**Личные устройства.** В целевой архитектуре телефон становится главным доверенным узлом. Телефон и DarkCard служат основными способами восстановления, а DarkRing получает ограниченные полномочия NFC-ключа. Если утрачены оба основных источника, предусмотрено ручное подтверждение личности через обращение к разработчикам по электронной почте.

**Ассистент.** В проектном сценарии VRM-персонаж сопровождает владельца между устройствами. Agent и Audit используют локальный LM Studio. Облачную модель, голосовую службу, мониторинг и базу данных можно планировать отдельно.

**Эксплуатация.** Для параллельной работы нескольких Orchestra нужны общее состояние и проверки согласованности. В проекте временных стендов CloudDesk заказ платных ресурсов предваряют смета и подтверждение владельца. Отдельный процесс должен освобождать ресурсы после испытаний.

[Карта проекта](docs/project-map.md) объединяет схему, реестр приложений и API, маршруты MCP и путь обновления. Реестр строится из исходников. CI проверяет, что карта актуальна.

**Макро контроль** в Orchestra показывает зарегистрированные узлы и связи между ними. **Микро контроль** показывает состояние служб, потоки данных и диагностику. Обе схемы используют данные выбранного экземпляра Orchestra. [Макро и Микро контроль](docs/control-graphs.md)

MCP открывает действия согласно роли и текущей сессии. Видимая навигация работает по временному согласию. Системные действия используют отдельные инструменты и проверки. [Инвентарь MCP](docs/project-map.md#mcp-по-http) · [Локальный исполнитель](tools/MysticEgo.UiAutomation/README.md)

**[Avatar & Creator Ecosystem — целевая спецификация](docs/avatar-creator-ecosystem.md)**

В документе описаны VRoid Hub, мультипровайдерная генерация, VTuber, OBS, улучшение моделей, интерактивные трансляции Ether and Chaos и правила лицензирования. Готовность отдельных сценариев описана в [руководстве по аватарам](docs/avatar-creation.md).

![Обзор Orchestra с тестовыми данными в тёмной теме](docs/design/screens/orchestra-overview.webp)

*Панель Orchestra на демонстрационных данных браузерной проверки.*

## Установка

1. Откройте [GitHub Releases](https://github.com/ZeroFantom/MysticEgo/releases) и скачайте установщик нужного приложения для Windows или Linux.
2. Для существующей площадки подключитесь к Global, настройте LocalDesktop и выдайте приглашение станции через Local. Для личного профиля используйте панель Audit или AuditDesktop.
3. Для своего сервера используйте CloudDesk или руководство по инфраструктуре. [Развёртывание](ops/infrastructure/README.md) · [Обслуживание Orchestra](docs/server-maintenance-recovery.md) · [Удалённые скрипты CloudDesk](docs/clouddesk-remote-scripts.md)

На странице скачивания у каждого клиента есть инструкция по установке. Подписанный Android APK появляется в списке после публикации отдельного пакета. [Приложения](https://orchestra.isdarkline.ru/desktop-downloads) · [Новости версий](docs/releases/beta7-r3.2.48.md)

### Обновления

| Клиент | Как находит и применяет релиз |
| --- | --- |
| **AgentDesktop / LocalDesktop** | После загрузки и проверки SHA-256 устанавливают обновление автоматически, когда приложение может перезапуститься. |
| **AuditDesktop / CloudDesk** | После загрузки показывают версию и список изменений. Установка требует подтверждения. |
| **Веб-панели и сервер** | Панель показывает установленную и опубликованную версии. Обновление узла выполняет серверная служба по своей политике. |
| **Android Preview** | Обновление зависит от опубликованного APK или настроенного канала распространения. |

Запущенные настольные клиенты опрашивают Orchestra каждые 20 секунд. Прямая проверка GitHub выполняется при запуске и каждые пять минут. Время установки зависит от доступности сети, загрузки артефакта, открытых операций и, где требуется, подтверждения. [Установщики Desktop](ops/desktop-releases/README.md) · [Серверное обновление](ops/orchestra-updater/README.md)

## Разработка

Сборка использует .NET 10 SDK, Node.js 24 и Python 3 для генерации карты.

~~~bash
dotnet build MysticEgo.Distributed.slnx -c Release
npm ci --prefix frontend
npm run build --prefix frontend
node --test desktop/desktop-updates.test.cjs desktop/interface-mcp.test.cjs
python3 scripts/project-map.py --check
~~~

Для локальной разработки запустите **npm run dev:orchestra --prefix frontend** и подключите API. Команды браузерного прогона описаны в [frontend/visual/README.md](frontend/visual/README.md). Результаты CI доступны в [GitHub Actions](https://github.com/ZeroFantom/MysticEgo/actions).

| Тема | Документация |
| --- | --- |
| Оформление и локализация | [Темы](docs/appearance-system.md) · [Языки](docs/localization.md) · [Карточки ссылок](docs/panel-social-motion.md) |
| Аккаунты и коллектив | [Управление доступом](docs/account-security.md) · [Чаты](docs/collective-chat.md) |
| Ассистент и VRM | [Настройка ассистента](ops/panel-assistant/README.md) · [VRM и стикеры](docs/avatar-creation.md) |
| Инфраструктура и разработка | [Capacity](docs/capacity-resilience.md) · [Development Workspace](docs/development-workspace.md) · [Дорожная карта](docs/development-roadmap.md) |

[Как внести изменения](CONTRIBUTING.md) · [Студия](https://orchestra.isdarkline.ru/studio) · [Задачи](https://github.com/ZeroFantom/MysticEgo/issues)

## Лицензия

[**Лицензия MysticEgo на сайте**](https://orchestra.isdarkline.ru/license) содержит краткое пояснение и контакт для коммерческого разрешения. [Скачать оригинал из текущей сборки](https://orchestra.isdarkline.ru/license.txt).


Код текущей редакции, принадлежащий DarkLie:Zero, доступен по [PolyForm Noncommercial 1.0.0](LICENSE). Для коммерческого использования, которое не покрывает эта лицензия, требуется [отдельное письменное разрешение](docs/legal/commercial.md). У прежних версий под Apache 2.0 и сторонних компонентов сохраняются их лицензии.

[Проверка документов регистрации](docs/legal/launch-review.md)

---

<div align="center">

**MYSTICEGO**

<sub>DarkLie:Zero · Инфраструктура / Программное обеспечение / Миры</sub>

[Сайт](https://orchestra.isdarkline.ru/studio) · [Релизы](https://github.com/ZeroFantom/MysticEgo/releases) · [Задачи и обсуждения](https://github.com/ZeroFantom/MysticEgo/issues)

</div>

## Android

В опубликованном предварительном релизе [R3.2.48](https://github.com/ZeroFantom/MysticEgo/releases/tag/v1.0.0-beta.7-r3.2.48) доступны сборки Windows/Linux. Подписанный Android-кандидат для R3.2.49 подготовлен для проверки в [GitHub Actions](https://github.com/ZeroFantom/MysticEgo/actions/runs/46337015995).

Публичное скачивание APK появится после выпуска и проверки файла в [GitHub Releases](https://github.com/ZeroFantom/MysticEgo/releases). Порядок сборки и публикации описан в [документации Android](mobile/android/README.md).

## Планируемые пользовательские знания и аналитика

[**Knowledge / Atlas / Observatory / Human Core**](docs/knowledge-atlas-human-observatory.md) — целевой контур для обычных пользователей: независимая база знаний, живая карта мира, открытые источники, проверка доказательств, офлайн-библиотеки, измерения устройств и сетей, личная активность, интересы, голос, физиология, распорядок и финансовая аналитика. Это долгосрочный план, не выпущенные функции; приоритеты стабильного ядра и безопасности сохраняются.
