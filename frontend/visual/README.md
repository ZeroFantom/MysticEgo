# Визуальные проверки в браузере

Запустите команды из корня репозитория с Node.js 24.

```sh
npm --prefix frontend ci --ignore-scripts
npm --prefix frontend run build
npm --prefix frontend/visual install --ignore-scripts --no-package-lock
npm --prefix frontend/visual exec -- playwright install --with-deps chromium
npm --prefix frontend/visual test
```

Playwright закреплён отдельной зависимостью и не меняет lock-файл основного фронтенда. Тесты запускают временные локальные серверы для пяти ролей, подменяют конфигурацию адресами loopback и отвечают на запросы API синтетическими данными. Внешние ресурсы блокируются.

## Связь с приёмкой базы

Тест Auth на временных SQLite и PostgreSQL проверяет вход и состояние сессии по HTTP. Отдельный браузерный прогон остаётся нужен для формы входа, состояния вкладки и восстановления панели после перезапуска. [Репетиция базы Auth](../../docs/auth-storage-cutover.md)

## Покрытие

- Orchestra, Global, Local, Agent и Audit на ширинах 390, 768 и 1440 px.
- Светлая и тёмная темы, упрощённое и иммерсивное оформление, сохранение настроек, пропорции изображений и горизонтальное переполнение.
- Боковое меню, профиль, топология, телеметрия, чат, кнопка показа пароля, колокольчик уведомлений и закрытие панели по Escape.
- Уменьшенное движение для стабильных снимков и отдельная проверка переключения анимаций.

GitHub Actions сохраняет PNG и `results.json` даже при ошибках. Локально смотрите папку `artifacts/` или задайте `VISUAL_OUTPUT`. Проверка оценивает основные сценарии и геометрию интерфейса. Сравнение снимков с эталоном, реальный API и запуск в Electron проверяются отдельно. Исходные дизайн-макеты Actions прикладывает отдельным временным артефактом.

## Публичные страницы Orchestra

Тест открывает студию, игру, финансы, страницу разработчика, загрузки и лицензию без входа. На телефоне он проверяет открытие меню и закрытие по Escape. В Ether and Chaos тест выбирает действие и переключает миры. На `/finance` и по старой ссылке `/investors` он проверяет раздел для партнёров, меняет число площадок и сбрасывает расчёт.

Снимки сделаны в Chromium на тестовых данных. При проверке первого экрана обращайте внимание на читаемость текста на фоне иллюстрации и отступ от плавающего меню.

Проверка editorial переключает язык в содержимом страниц, проверяет контраст кнопок при наведении и разрыв названия MysticEgo на узком и широком экране. При ручной приёмке сравните также заголовок вкладки, описание страницы и подписи полей с выбранным языком.

![Студия MysticEgo, 1724 × 846](../../docs/design/screens/studio-home.jpg)

| Истории студии | Разработчик |
| --- | --- |
| ![В клубе](../../docs/design/screens/studio-stories.jpg) | ![Путь разработчика](../../docs/design/screens/developer.jpg) |

![Страница игры на упрощённом китайском](../../docs/design/screens/game-zh.jpg)

![Первый экран Ether and Chaos](../../docs/design/screens/ether-and-chaos.jpg)

| Проекты студии | Лицензия |
| --- | --- |
| ![Проекты](../../docs/design/screens/studio-projects.jpg) | ![Лицензия](../../docs/design/screens/public-license.jpg) |

![Финансы и партнёрство в светлой теме](../../docs/design/screens/public-funding.jpg)

### Вход и регистрация

В браузере проверьте переход в студию из обоих режимов. Поиск настольных клиентов должен начинаться только по кнопке с разрешения пользователя. Клавиатурой можно сменить язык и вернуться к вводу без потери фокуса.

![Вход в Orchestra в светлой теме](../../docs/design/screens/orchestra-entry.png)

| Вход в Audit | Регистрация в Audit |
| --- | --- |
| ![Вход на узком экране](../../docs/design/screens/audit-entry.png) | ![Регистрация на узком экране](../../docs/design/screens/audit-registration.png) |

## Реальные локальные API (R3.3.5)

Отдельный прогон без подмены ответов API: сначала соберите пакет единым Installer (см. [приёмка](../../docs/cross-client-acceptance.md)), установите Playwright и Firefox:

```bash
npm --prefix frontend/visual install --ignore-scripts --no-package-lock
npm --prefix frontend/visual exec -- playwright install firefox
node frontend/visual/runtime.mjs
```

Сценарий сам запускает и останавливает временную лабораторию, проверяет вход/сессию/выход, локальные объявления узлов и два разрешения экрана. Отчёт и снимки синтетического аккаунта сохраняются в frontend/visual/artifacts/runtime (или VISUAL_OUTPUT). Не используйте рабочую установку. Сетевой sandbox ОС не создаётся. HTTPS KYC, MCP, реальные устройства и системные команды не проверяются этим прогоном.

Runtime additionally checks fixed read-only Agent system.info via Local and Global and authenticated Orchestra diagnostic MCP. Reports only fixed scenario/checkpoint names, no hardware output. Browser cases are independent and explicitly handle privacy/release dialogs. No arbitrary commands, external providers or actual local model inference.
