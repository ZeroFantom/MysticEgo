# Personal assistant workspace direction

Reference: https://knice.tech/ (Astra, KNICE Technologies). Use interaction patterns, not its branding, assets, character, wording or layout verbatim.

MysticEgo keeps its own visual identity and security model. The chat is the main surface, while the side area exposes actual persona, voice settings, existing VRM studio and automation routes. Model information is displayed only from the real API; unavailable features must not have simulated success states.

Future work: multi-conversation history, push-to-talk/STT, approved local commands and graphical workflows, notes/tasks/calendar with explicit account permissions, reminders and opt-in memory, pluggable MCP/skills and desktop continuity. Keep remote access owner-authorized; no silent computer actions, credentials, destructive operations or plugin installation. Avoid displaying fictitious telemetry, music playback, weather or tasks as live data.

## Поиск дубликатов в AuditDesktop

В Linux-версии AuditDesktop войдите в аккаунт и включите разрешение «Управление приложениями» в настройках безопасности аккаунта. В карточке «Поиск дубликатов» нажмите «Выбрать папку и проверить». Системное окно выбора папки подтверждает доступ только для этого запуска. Во время поиска можно нажать «Отменить поиск».

Приложение группирует файлы по размеру и SHA-256, затем сверяет совпадения побайтово. В результатах видны пути относительно выбранной папки. Приложение пропускает скрытые записи, ссылки, вложенные точки монтирования и недоступные объекты. Поиск читает файлы и не удаляет, не перемещает и не перезаписывает их. Пути и результаты остаются в окне AuditDesktop. Веб-панели и MCP не управляют поиском.

Пределы одного поиска составляют 30 секунд, 10 000 записей каталога и 1 ГиБ суммарного чтения. При достижении предела или отмене частичный результат отбрасывается. В успешном результате отображается до 250 путей. Linux-пилот использует дескрипторы каталогов в `/proc/self/fd` и идентификаторы монтирования из `/proc/self/fdinfo`.
