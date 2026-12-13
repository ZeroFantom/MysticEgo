# Визуальные проверки в браузере

Запустите команды из корня репозитория с Node.js 24.

```sh
npm --prefix frontend ci --ignore-scripts
npm --prefix frontend run build
npm --prefix frontend/visual install --ignore-scripts --no-package-lock
npm --prefix frontend/visual exec -- playwright install --with-deps chromium
npm --prefix frontend/visual test
node frontend/visual/avatar-hit-test.mjs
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

Браузер открывает игру, финансовую модель и страницу инвестора без входа. Проверка проходит по ссылке внутри игры, меняет число площадок в калькуляторе и сбрасывает пример. На телефоне она открывает меню разделов и закрывает его клавишей Escape.

![Финансовая страница на экране шириной 390 пикселей](../../docs/design/screens/finance-mobile.webp)

## Реальные локальные API (R3.3.5)

Отдельный прогон без подмены ответов API: сначала соберите пакет единым Installer (см. [приёмка](../../docs/cross-client-acceptance.md)), установите Playwright и Firefox:

```bash
npm --prefix frontend/visual install --ignore-scripts --no-package-lock
npm --prefix frontend/visual exec -- playwright install firefox
node frontend/visual/runtime.mjs
```

Сценарий сам запускает и останавливает временную лабораторию, проверяет вход/сессию/выход, локальные объявления узлов и два разрешения экрана. Отчёт и снимки синтетического аккаунта сохраняются в frontend/visual/artifacts/runtime (или VISUAL_OUTPUT). Не используйте рабочую установку. Сетевой sandbox ОС не создаётся. HTTPS KYC, MCP, реальные устройства и системные команды не проверяются этим прогоном.

Runtime additionally checks fixed read-only Agent system.info via Local and Global and authenticated Orchestra diagnostic MCP. Reports only fixed scenario/checkpoint names, no hardware output. Browser cases are independent and explicitly handle privacy/release dialogs. No arbitrary commands, external providers or actual local model inference.
