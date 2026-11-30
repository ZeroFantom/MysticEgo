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
