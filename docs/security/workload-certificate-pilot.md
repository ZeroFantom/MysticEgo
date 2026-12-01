# Пилот certificate-bound workload

Это ограниченный opt-in пилот для существующего scoped peer admission (Auth → Global/Local → Orchestra). Он не включает production и не доказывает покрытие всех account/device/MCP токенов. Формат cnf/x5t#S256 следует RFC 8705 §3.1: https://www.rfc-editor.org/rfc/rfc8705.html#section-3.1. Подпись workload proof и проверка live revision остаются обязательными.

## Изолированная конфигурация

- Auth: для конкретного WorkloadGrant с положительной KeyRevision установить ClientCertificateSha256 в канонический base64url SHA-256 DER сертификата клиента. При отсутствии/несовпадении сертификата выдача отклоняется. Публичный ключ workload proof и отдельный TLS private key хранить раздельно.
- Global/Local: Node:WorkloadClientCertificatePath и Node:WorkloadClientCertificateKeyPath — абсолютные пути к PEM сертификату и ключу; Node:RequireCertificateBoundWorkload=true. Не хранить ключ в репозитории. Действующий scoped peer admission должен быть включён.
- Orchestra: Managed:RequireCertificateBoundWorkload=true вместе с Managed:RequireScopedPeerAdmission=true и live workload trust. Непривязанные токены и предъявление чужого сертификата отклоняются. Bound token не разрешается даже при отключении флага, если сертификат не совпадает.
- Auth и Orchestra должны непосредственно завершать TLS с доверенной PKI и проверкой цепочки/назначения/срока сертификатов. Не использовать заголовки с пересланными сертификатами, режимы доверия всем сертификатам, небезопасный HTTP или прокси, который завершает TLS вместо сервиса. В этой итерации Kestrel/CA не конфигурируются автоматически. Клиент использует стандартную проверку сертификата сервера.
- Согласованная ротация TLS сертификата требует новой независимой workload proof key revision с новым ключом, отзыва предыдущего поколения и синхронизированной конфигурации всех реплик. Изменение pin при той же ревизии без cutover запрещено эксплуатационно; durable certificate revision enforcement ещё требует реализации.

## Доказательства и ограничения

Добавлены тесты выдачи с совпадающим сертификатом, отказа без/с чужим сертификатом, отказа legacy validator, downgrade live trust, resource access с правильным/чужим сертификатом и без HTTPS. Тесты используют синтетические сертификаты и HttpContext, не доказывают реальный TLS handshake или production PKI. Следующая приёмка: отдельный CA, доверенные/чужие/отозванные сертификаты на реальном Kestrel, полный Auth/Orchestra transport, ротация и отказ прокси. Привязка device/account tokens, другие relying parties и ASVS verified остаются открытыми. Не включать в production.
