---
name: mysticego-ui-review
description: Используй для проверки дизайна MysticEgo, адаптивности, локализации, контраста и клавиатурной навигации в веб-панелях и настольных клиентах.
---

# Визуальная приёмка

1. Сверь `git status -sb`, `git rev-parse HEAD`, задачу и `docs/appearance-system.md`. Найди экран на текущем SHA через `git ls-files frontend/packages/ui/src desktop/station tools/MysticEgo.CloudDesk/src`. Orchestra и Global открываются в облаке, Local — в сети площадки. AuditDesktop, AgentDesktop и CloudDesk проверяй в нативном окне. Веб-вход Audit и Android WebView проверяй отдельно при применимости.
2. На синтетических данных сохрани исходный кадр и шаги воспроизведения. На ширинах 390, 768 и 1440 px проверь обе темы, шрифты, переполнение и доступ к основному действию. Для длинного заголовка добавь проблемную ширину из отчёта. Проверь наведение, клавиатурный фокус, Escape, возврат назад и сокращённое движение. Убедись, что при переключении RU, EN, ZH и KO обновляются текст страницы, диалоги, ошибки, заголовок вкладки и доступные подписи.
3. Для веб-изменения сверяй команды с `frontend/visual/README.md`. Базовый прогон из корня на Node.js 24 с установленным Chromium для Playwright и зависимостями соответствующей ветки.

```sh
npm --prefix frontend run build
node --test frontend/scripts/localization.test.mjs
npm --prefix frontend/visual test
```

4. Если на этом SHA есть `frontend/visual/station-launcher-smoke.mjs`, проверь Audit и Agent командой `node frontend/visual/station-launcher-smoke.mjs`. Затем LOCAL проверяет запуск из ярлыка на доступных Windows и Linux, смену масштаба, перетаскивание и кнопки окна. После выхода из профиля личный диалог исчезает. Роли Agent и Audit не смешиваются.

Сравни кадры до и после в одинаковых условиях. Отчёт для #326 по `docs/AGENT_PROTOCOL.md` должен содержать SHA, маршрут или окно, размеры, язык, тему, фактическое поведение и непроверенные устройства. Удали из публикуемых снимков личные данные и адреса стендов.
