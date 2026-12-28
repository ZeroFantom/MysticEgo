# Карточки звонков MysticEgo

В Android-клиенте один значок запуска. В debug доступны «Телефон» → ⋮ → «Входящие звонки». Действие Android `ACTION_DIAL` открывает набор без автоматического вызова. В release отсутствует регистрация системного телефона.

## Два вида звонков

* В Audit при входящем вызове показываются уведомление и экран звонка. Портрет из каталога и разрешённый ранг доступны для подтверждённого контакта с открытым профилем. Скрытый профиль не раскрывается через социальное имя. Открытие уведомления само по себе не принимает вызов.
* При звонке через SIM полноэкранная карточка относится к [InCallService](https://developer.android.com/reference/android/telecom/InCallService). Для проверки нужен назначенный владельцем телефон по умолчанию. При разблокированном устройстве Android может показать сначала системное уведомление. Откройте его для перехода к карточке. В уведомлении нет имени, изображения и номера. Конкретный способ показа выбирает Android.

## Проверка на тестовой SIM

1. Откройте «Предпросмотр карточки звонка». Это только вымышленные данные. Проверьте варианты с портретом, без фото и со скрытым номером. «Ответить», «Отклонить» и «Завершить» в предпросмотре меняют только его вид.
2. Для реального испытания на Android 10+ сначала запомните прежнюю звонилку. Включите уведомления приложения и высокую важность канала входящих, на Android 14+ проверьте разрешение полноэкранного вызова. Нажмите «Выбрать MysticEgo для звонков» и подтвердите роль в Android. Проверьте, как открыть «Приложения по умолчанию» для возврата к прежней звонилке. Для контактных фото требуется доступ к адресной книге.
3. Проверьте обычный и скрытый номер, блокировку, два разных контакта с одним номером и второй вызов при открытой DTMF-клавиатуре. На заблокированном экране скрываются персональные данные. В неоднозначном случае персональное фото не подставляется. Для Audit нужна явно сохранённая привязка, действующий WebView личного пространства и разрешение владельца профиля. При холодном старте возможны только локальные сведения. Номер и данные Android не уходят в Audit. При проверке профиля сервер получает запрос по ID Audit. Привязка не удостоверяет личность звонящего.
4. Звук звонка обеспечивает Android. Проверьте кнопки уведомления, ответ голосом, удержание, переключение аудио, Bluetooth, выбор SIM и DTMF. Старая кнопка отклонения не должна завершить уже принятый вызов. Перед выпуском отдельно проверить OEM-ограничения, пропущенные вызовы, видеосвязь оператора и конференции. Не используйте для испытаний экстренные номера.
5. Верните штатное приложение через «Настройки Android» → «Приложения по умолчанию» → «Телефон». Сверьте результат в системе. Не оставляйте экспериментальную сборку основной на устройстве, от которого зависит приём важных звонков.

Историю можно открыть отдельно после назначения роли и предоставления доступа. Привязки в истории и проверяемые связи в карточках адресной книги имеют разные правила.

## In-call controls

Debug lab now displays microphone state as confirmed by Telecom, supports mute, earpiece/speaker/headset/Bluetooth routes reported by Android, and DTMF keypad for an active call only. Android 14+ uses CallEndpoint and OutcomeReceiver; older devices use CallAudioState supported routes. Route selection is not shown as successful until confirmed by Telecom callback. DTMF sends one bounded 180 ms tone, stops previous tone first and stops on call removal, inactive state, UI stop or service destruction. Digits are not stored or uploaded. Caller name and number have independent presentation checks. The unit fixture checks DTMF characters only; actual audio routing, duration, Bluetooth, permission loss, simultaneous calls and IVR require real-device validation. Release still excludes all dialer lab components.

## Local call history

The debug-only history screen reads up to 100 Android CallLog records after explicitly opening the screen, holding ROLE_DIALER and granting READ_CALL_LOG. It offers missed-only filtering and opens a selected ordinary number in the dial pad without placing a call. No history copy, upload, modification, export, location or call recording. Presentation-restricted names and numbers are hidden; data is cleared from the screen on stop, and permission/role are rechecked before displaying results. The release manifest does not request READ_CALL_LOG. Test denied/revoked role, hidden caller, missed calls, and query behavior on real Android before release. Reference: https://developer.android.com/reference/android/provider/CallLog.Calls .

## Grouped calls and private identity annotations

Recent / People tabs work on the same latest 100 call-log rows. Type (all/missed/outgoing/incoming) and contact filter (all/known/unknown) are independent, non-destructive. Known means a unique current Android PhoneLookup match, not a cached caller name. Requires explicit READ_CONTACTS and successful local lookup; otherwise the contact filter is disabled. Group by matched contact ID (can have multiple numbers) or exact number after removing ordinary formatting. No suffix-based or name-based merging; presentation-restricted/invalid numbers remain separate. Groups sort by latest matching call and expand to show individual records. Counts apply only to the loaded and filtered rows.

Each ordinary number can have a private device-local tag and a manually entered MysticEgo player UUID. This is not verified ownership; data remains in private app preferences, not bound to a logged-in MysticEgo account. Local users of the same Android profile can see it. Clear a link from the edit dialog. Opening a card sends only the manually supplied UUID to the fixed official HTTPS Audit path in the normal browser; it may require login. Server card depends on separate player-card PR; no automatic phone lookup or contact upload. A reassigned number may invalidate a manual mapping; do not treat it as a security signal. Cross-device aliases, full name fields and opt-in shared tags are future work.

## Integrated Mobile and Rift build

This branch consolidates #160, #162, #169 and #163 on current main, preserving Phone Lab as debug-only. Native More menu includes Spatial Rift opt-in; foreground Wi-Fi observation still requires explicit consent, Android 12+ and compatible open/OWE Wi-Fi. Native WebView media requests now accept microphone, camera or both together, only after an explicit confirmation and all requested Android runtime grants, with exact page binding and no concurrent permission requests. Screen sharing still depends on browser capability and is not claimed for Android WebView. Test combined grant/partial denial, permission cancellation, navigation during prompts, network changes, phone role withdrawal and physical calls. No release dialer role, no background location or conference client.
