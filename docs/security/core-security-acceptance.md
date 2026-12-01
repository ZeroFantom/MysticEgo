# Блок 1 — сводная приёмка Core Security

Дата: 01.12.2026. Подтверждённая исходная точка: [3305102](https://github.com/ZeroFantom/MysticEgo/commit/330510259ca3c8a3f20a5bc7b3f8a8e17bbbd5df), 15/15 workflow success. Следующий коммит 6bf5f29: CI при сверке выполнялся. Не считать его принятым до проверки конкретного run.

| Граница | Подтверждённое доказательство | Что ещё не доказано |
|---|---|---|
| Auth | [Auth Security](https://github.com/ZeroFantom/MysticEgo/actions/runs/46660857194): guarded HTTPS/JWT signup/login/refresh/logout, отказ при потере полномочий, сессии/RBAC и PG receipts | Полнота всех реальных маршрутов/конфигураций и всех relying parties; sender-constrained tokens для ASVS L3; внешние провайдеры |
| DarkIdentity | Внутренние guarded операции и recovery proof fixtures в том же CI | Реальные устройства, защищённое хранение ключа, готовность публичной ceremony; не открывать пилот без приёмки |
| Recovery Authority | Независимые PostgreSQL роли, CAS, invalidation, одноразовые proofs, runtime window; существующий AES-GCM fixture | Новый полный fenced encrypted snapshot round trip ещё pending CI. Не доказана безопасная эксплуатационная активация restore; offline window требует остановки всех writers и независимого решения owner. При crash последняя копия может оставаться непригодной для доверенного восстановления |
| Execution Authority / Agent | [Auth Security](https://github.com/ZeroFantom/MysticEgo/actions/runs/46660857194) и [Collective](https://github.com/ZeroFantom/MysticEgo/actions/runs/46660857354): SignalR/HTTPS/JWT/PG/SQLite, payload binding, отказ при replay/cancel/revocation | Fixture Auth и безвредный invoker; production identity/TLS, полнота исторического импорта ID, фактическое исполнение на устройстве и отсутствие bypass |
| Orchestra / workload | Scoped peer admission, public trust rotation и live-session fixtures в Collective CI | Полная топология, все parent routes, проверка взаимной аутентификации, конфигурация без legacy fallback; прямой Orchestra hub не является strict issuer |

## Решение о статусе

Блок 1 остаётся активным. Критерии не изменяются; следующие действия относятся к имеющимся пяти границам. Матрица ASVS хранит partial evidence, не является сертификатом. Отдельно проверить применимость OAuth-требований к собственным токенам; отсутствие sender constraint и взаимной криптографической идентификации не объявлять N/A без review. Физические и эксплуатационные сценарии выполнять на выделенной среде; не выдавать зелёный unit/fixture CI за production acceptance. Не включать strict production, не закрывать эпики и не сливать main до подтверждения. 
