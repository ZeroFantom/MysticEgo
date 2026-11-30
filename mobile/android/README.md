# MysticEgo Mobile · Android

Экспериментальный Android-клиент для адаптивных панелей MysticEgo. Требования: Android 8+ (API 26), compile/target API 36, Java 17, Android Gradle Plugin 8.13.2 и Gradle 8.13. Клиент использует существующие сервер и аккаунт. При запуске открывается личный Audit; явные ссылки из браузера могут открыть Orchestra или поддерживаемую личную страницу.

## Сборка

Установите JDK 17, Gradle 8.13, Android SDK 36 и Build Tools 36.0.0. Запустите из этой папки:

```sh
gradle --no-daemon :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleRelease
```

CI публикует временный артефакт **debug APK** с пакетом `ru.isdarkline.mysticego.debug`. Его можно установить вручную. Ссылки рабочего приложения адресованы пакету `ru.isdarkline.mysticego`. Release APK требует отдельной подписи. Для тестов используйте выделенную учётную запись. Отладочный или неподписанный APK нельзя выдавать за официальный установщик.

## Переход из браузера в приложение

На https://orchestra.isdarkline.ru браузерная панель показывает закрываемую подсказку для Android по локальным данным User-Agent и платформы, без дополнительной аналитики. Приложение не запускается автоматически, наличие установки не проверяется. Явная ссылка Chrome адресована `ru.isdarkline.mysticego` и передаёт только фиксированный ключ маршрута. Если переход недоступен, открывается `/desktop-downloads#android`. В других браузерах остаются ссылка установки и обычный веб-интерфейс. Для локальной отладочной проверки установите доверенную сборку и явно укажите её пакет в adb:
```sh
adb shell am start -a android.intent.action.VIEW -d mysticego://open/audit-assistant ru.isdarkline.mysticego.debug
```

Параметры запроса, фрагменты, токены и произвольные адреса не передаются. Неизвестный маршрут ведёт на корневую страницу. Сессии WebView и внешнего браузера независимы. WebView требует HTTPS и точного совпадения основного origin, отклоняет ошибки сертификата и не предоставляет JavaScript-мост, доступ к файлам, произвольную внешнюю навигацию или нативные действия. Авторизацию проверяет сервер. Нативный QR-сканер запрашивает `CAMERA` при явном открытии. Доступ веб-контента к камере и микрофону запрещён.

## Приёмка и выпуск

- [ ] Проверить сборку, lint и маршруты в CI, затем отладочную сборку на телефоне или эмуляторе с актуальным WebView и выделенным тестовым аккаунтом.
- [ ] Проверить вход, выход, отзыв сессии, доступ к Audit и Orchestra, навигацию назад, обновление, ссылки с установленным приложением и без него, запасной переход Firefox/Chrome, поворот экрана и повтор после потери сети.
- [ ] Проверить доверенный контент WebView, источники ресурсов и политику браузерной авторизации. Расширение доступа к микрофону, загрузка медиа, уведомления, автономные функции и другие серверы остаются отдельными задачами.
- [ ] Настроить защищённую подпись. После получения сертификата настроить проверяемые HTTPS Android App Links через Digital Asset Links. Пользовательская схема пока не подтверждает домен.
- [ ] Опубликовать проверенный подписанный APK и контрольную сумму. Сверить карточку установки с опубликованным файлом.
- [ ] Проверить отображение от края до края, клавиатуру, экранный диктор и локализацию на реальных устройствах.

Справка: [Android Gradle Plugin](https://developer.android.com/build/releases/agp-8-13-0-release-notes) и [переходы Chrome на Android](https://developer.chrome.com/docs/android/intents).

## Вход по QR и оформление

Принимающее устройство создаёт локальный проверочный параметр и QR-запрос на две минуты. Уже вошедший пользователь открывает безопасность аккаунта, сканирует QR нативным или поддерживаемым браузерным сканером либо вставляет ссылку, сверяет шестизначный код и подтверждает вход. Запрос погашается один раз через шлюз cookie того же origin. Механизм Desktop проверяет, что подтверждающая сессия активна. Ротация refresh-токена может потребовать повторного запроса. QR не содержит учётных данных. Перезапуск Auth удаляет незавершённые запросы. В изолированной среде проверьте истечение, отзыв исходной сессии, отмену, повтор, попытки с другим аккаунтом и разрешение камеры.

В оформлении используются значок с полумесяцем и орбитой, обложка в стиле портала, скруглённые карточки и нижнее меню. Новые растровые материалы импортируются отдельно. Пока используются общие ресурсы MysticEgo.

## Первый запуск и QR контакта

Перед запуском WebView приложение показывает локальный отчёт об устройстве, просит подтвердить ознакомление и предлагает выбрать доступ к камере. При отказе обычный вход остаётся доступен. Приложение не запрашивает полный доступ к файлам, микрофону, фоновой геолокации, специальным возможностям, администрированию устройства или SMS. В User-Agent Auth передаются ограниченные сведения о модели, ОС и клиенте. Сканер принимает каноническую ссылку входа или контакта с GUID и открывает поиск без отправки заявки. Перед рабочим выпуском опубликуйте и настройте версии условий и политики согласно [инструкции](../../docs/legal/mobile-rollout.md). Политика разрешений Desktop сохраняется.

Шестизначный код виден только на принимающем устройстве. Подтверждающий пользователь вводит его вручную. После пяти ошибок запрос аннулируется. Во время сетевого обмена отмена через интерфейс недоступна. Уход со страницы может оставить отдельно отзываемую сессию до истечения срока. Проверьте это и синхронизацию вкладок при приёмке.


## Действия устройств, модели и камера

- В безопасности аккаунта откройте подключение устройств. Включите приём в обоих активных клиентах, выберите другую сессию, отправьте фиксированное действие и подтвердите его на приёмнике. MCP использует `POST /api/auth/device-actions/mcp`. В `tools/list` доступен `device.request` с UUID активной сессии того же аккаунта и действием `open-assistant`, `open-collective`, `open-profile` или `open-avatars`. Запрос одноразовый и действует две минуты. Обе сессии должны быть активны. Команды ОС, камера, произвольные ссылки и оболочка недоступны. Диагностика PC Agent использует собственную проверку прав. Нативным межустройственным действиям нужны отдельное сопряжение агента и согласие.
- Кнопка ИИ подключается к доверенному OpenAI-совместимому серверу на `127.0.0.1`, например PocketPal AI или llama.cpp. Укажите порт, идентификатор загруженной модели и ключ. Передаётся только текущий текст. История и ключ не сохраняются, перехода на удалённый сервер нет. Это адаптер API.
- Обычный чат работает на настроенном узле MysticEgo. Для внешнего текстового API нужны `MobileCloud:Endpoint` (точный HTTPS-маршрут `/v1/chat/completions`), `MobileCloud:Model` и секрет `MobileCloud:ApiKey`. Для речи используются `VoiceTranscription:Endpoint` (HTTPS или локальный HTTP), `VoiceTranscription:Model` и секрет `VoiceTranscription:ApiKey`. Пользователь подтверждает отправку текущего текста или аудио. История, инструменты и учётные данные поставщику не отправляются. Ограничение аудио: 30 секунд и 5 МиБ. Сервис не сохраняет аудиофайл. Сообщите пользователю сроки хранения у поставщика. Автоматической смены поставщика нет.
- В разделе AR поверх камеры показывается 3D-аватар VRM с ручным размещением, масштабом и анимацией. Кадры остаются на устройстве. Для привязки к физическому миру нужны проверка поверхности, якоря, положение камеры, глубина и мост к рендереру. Разрешения камеры и микрофона запрашиваются отдельно, захват останавливается при уходе со вкладки или скрытии документа. Базовый клиент поддерживает Android 8. Модели и ARCore зависят от оборудования.
- При приёмке проверьте изоляцию сессий, отзыв, истечение, камеру и микрофон телефона, обоих поставщиков на синтетических данных, API-ключи, границы loopback, медленные и отменённые запросы, загрузку CPU/GPU и нагрев. Перед рабочим развёртыванием проверьте настройки поставщиков и документы.


## Mobile Agent — пилот нативной регистрации

На канонической HTTPS-панели создайте одноразовый код регистрации и вставьте его в нативный экран MCP. Auth выпускает ключ с ограниченными правами. На сервере хранится хеш SHA-256, локально ключ защищён AES-GCM через Android Keystore. Он недоступен WebView и общим API аккаунта. Регистрация хранится в SQL Auth. Включите приём на экране MCP и подтверждайте отдельно `battery-status`, `vibrate` или `open-assistant`. Первые два действия вызывают Android API, последнее открывает фиксированный маршрут. При уходе с экрана приём прекращается. Сервер может показывать последний сигнал активности до 35 секунд. Результаты сообщает устройство. Для постоянного отключения сначала отзовите ключ на сервере. Перед выпуском проверьте изоляцию аккаунтов, отзыв, перезапуск, истечение и работу на телефоне.

Регистрация требует отдельного подтверждения в аккаунте и в нативном экране. Она не заменяет публикацию и версионирование документов. Ключ агента сохраняется после выхода из веб-клиента до явного отзыва. Принимать нативные запросы можно только на активном экране. Регистрация и история команд отделены от разрешений Desktop.

Запросы хранятся в журнале действий SQL. Уже принятые действия не выдаются повторно после перезапуска. Ожидающие запросы истекают через две минуты. В безопасности аккаунта доступны последние 50 записей. При обращении чистятся записи старше 30 дней, также действуют лимиты на аккаунт. Проверки отправителя, цели и активной сессии входят в условное обновление. Журнал не подтверждает факт выполнения независимо от устройства.

Телефон → ПК. В безопасности аккаунта откройте компьютеры и диагностику MCP. Доступ только для чтения, по умолчанию отключён. На Orchestra нужны `MobilePc:OwnerId` и `MobilePc:AllowedTargets`, права разработчика и выполнения команд, а также подключённая цель с `system.health` или `integrations.status`. Используется существующий журнал команд. Регистрация Android не даёт прав на запуск приложений или управление ОС.

Пилот запуска приложений. Настройте `MobilePc:LaunchProposalsEnabled` на Orchestra и `MYSTICEGO_MOBILE_LAUNCH_ENABLED` на интерактивном ПК, сохранив владельца и локальный список псевдонимов. Телефон передаёт только псевдоним. Путь и запуск подтверждаются на локальной странице безопасности ПК. С телефона доступен статус. MCP не подтверждает запуск. Перезапуск ПК сбрасывает предложения, решение попадает в журнал узла. Проверяйте на разрешённом тестовом приложении и выделенном аккаунте.

## Пилот встроенного выполнения моделей

В меню ИИ доступны встроенный LiteRT-LM 0.18.0, loopback API, серверный ассистент и настроенные внешние сервисы текста и речи. CPU-движок работает в отдельном процессе `:localai` с тем же UID. Импортируйте доверенный `.litertlm` до 1,5 ГиБ через системный выбор файла и проверьте SHA-256 из независимого источника. Файл заменяется атомарно после проверки. Временные файлы удаляются при следующем запуске. Движок проверяет ARM64, память, батарею и температуру, ограничивает контекст 2048 токенами и вывод 512 токенами. Автоматический вызов инструментов отключён. Движок закрывается после запроса, а уход с активного экрана завершает его процесс. Совместимость и лицензии проверяются отдельно на устройстве.

Пространственный AR в Chrome может запросить временный якорь после попадания в пол или стол. Для процедурной ходьбы выберите точку примерно той же высоты в радиусе метра. Аватар скрывается при потере отслеживания. Якоря не сохраняются, препятствия и перекрытия не учитываются. Если API якорей недоступен, используется размещение в текущей сессии. Нужна проверка на устройстве с ARCore.

## Действия устройств в активном окне, версия 2

Панель подключения устройств можно свернуть. Приём включается явно. Разрешение на фиксированные действия истекает через 35 секунд. Уход из активного окна выключает приём и отменяет ожидающие запросы. Все сессии могут запросить короткий сигнал. Android также поддерживает открытие настроек приложения и локального отчёта. Для нативного выполнения нужны одобренный запрос, второе локальное действие и системное подтверждение. Допустимы ровно три фиксированных маршрута. Отчёт устройства наружу не передаётся. Браузер ПК воспроизводит ограниченный звуковой сигнал с видимым откликом. Запуск настольных приложений, стабильная идентификация узла и аттестация исполнения остаются отдельной работой. Статус `approved` означает одобрение.

## Путешествие души
Профиль в защищённой панели Orchestra/Audit использует общую веб-реализацию: при настроенном авторитетном мире показывает собственные задания, эпоху, опубликованные события и хронику. Нет локальной копии игрового состояния или прямых команд в хранилище; без актуального снимка показывает недоступность. Android остаётся preview до подписанной сборки и проверки на устройстве.

## Публикация подписанного APK
После приёмки подготовьте защищённое окружение GitHub `android-release` с секретами `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS` и `ANDROID_CERT_SHA256` (64 шестнадцатеричных символа). Сохраните отдельную офлайн-копию релизного ключа. Запустите **Signed Android distribution** из `main` с существующим проверенным тегом релиза, допускающим добавление файлов, и точным SHA его коммита. Workflow проверяет происхождение коммита, собирает и тестирует его, сверяет сертификат и пакет, затем выгружает контрольную сумму и APK без замены файлов. Android Preview проверяет тот же скрипт временным ключом и проверяет отказ при неверном сертификате. При частичном сбое проверьте список загруженных файлов перед восстановлением. Каталог видит APK с установленным именем и SHA-256 GitHub в опубликованном релизе. Отпечаток файла подтверждает целостность, а сертификат проверяется отдельно в защищённом workflow.

Для первого ключа запустите команду на устройстве владельца с JDK и авторизованным GitHub CLI. Окружение должно существовать. Скрипт загружает только отсутствующие секреты и сохраняет зашифрованный PKCS12 локально. До публикации сделайте резервную копию и сохраните отдельно пароль. Команду запускайте из корня репозитория.

```bash
bash mobile/android/release/configure-first-key.sh
```

При обрыве запустите ту же команду на том же устройстве с тем же паролем. Если ключ уже использовался для выпуска, настройте его напрямую.

Команда первого выпуска R3.2.48:

```bash
gh workflow run android-distribution.yml -R ZeroFantom/MysticEgo --ref main \
  -f release_tag=v1.0.0-beta.7-r3.2.48 \
  -f expected_sha=6b663ade1a0b7cce7e80e86f176adb6e99d5153a
```

После подтверждения и публикации скачайте оба файла и выполните `sha256sum -c SHA256SUMS-android.txt`. После обновления кэша GitHub проверьте APK в публичном каталоге. Для следующих версий используйте тот же релизный ключ.

## Подписанный кандидат следующего общего релиза

`.github/workflows/android-signed-candidate.yml` готовит **только артефакты кандидата** из точного проверенного SHA главной ветки. Вызов требует тег, SHA и явно выбранный `android_version_code` (он должен превышать все ранее распространённые APK). Действующий защищённый environment `android-release` и пять переменных подписи остаются обязательными. Проверяются unit-тесты, release lint, идентификатор пакета, версия, отсутствие debuggable, подпись и SHA-256. Артефакт содержит APK, SHA256SUMS-android.txt и manifest SHA/тега/версии; ключи не включаются.

В будущей общей сборке необходимо скачать именно этот артефакт, проверить manifest относительно того же SHA, проверить SHA-256 и добавить APK + SHA256SUMS-android.txt к остальным файлам черновика до публикации. Не считать релиз полным, пока не пройдены проверки на устройстве и подписанный APK не входит в опубликованные файлы. Подготовка кандидата сама ничего не публикует. Порядок выпуска R3.2.49 описан в [руководстве публикации](../../docs/releases/r3249-publish-runbook.md); отдельный android-distribution.yml применяется для уже опубликованного проверенного релиза.

## Target architecture — Mobile Authority / DarkIdentity / Presence

Android Preview remains a preview. The agreed target is a first-class personal node with the highest priority within the account owner's existing permissions, hardware-backed per-device signing keys, NFC challenge-response for DarkCard and delegated DarkRing, and VRM continuity across Mobile, Audit and Agent. DarkCard and the trusted phone are the two primary recovery sources. If both are lost, only a manual identity review initiated by emailing the developers may restore access; email is not an automatic reset credential. NFC login to MysticEgo is separate from Android lock-screen access; hardware compatibility is unverified. No claim that these target features are implemented by the existing AgentCredential AES key, QR, WebView or local inference pilots. See [architecture](../../docs/architecture.md) and [scenarios](../../docs/architecture-examples.md).

## DarkIdentity local diagnostic (R3.2.47 foundation)

The KEY button opens a native, non-exported screen. It reports optional NFC adapter presence and secure screen-lock configuration. An explicit Android device-credential confirmation precedes a temporary P-256 Android Keystore signature self-test; the diagnostic key is deleted, and abandoned diagnostic aliases are cleaned on the next test. Hardware-backed status is a local KeyInfo observation, not verified attestation. No NFC tag content is read; no account key, token, network request or WebView bridge is created. Real hardware and signed APK acceptance remain required. The existing Mobile Agent AES credential remains separate and cannot become a recovery credential.

## Isolated candidate enrollment pilot

KEY → Candidate enrollment creates/reads a persistent P-256 key in Android Keystore scoped to the manually entered account UUID and Auth realm. Copy public key into the enabled pilot on Account Security; the current password is entered only in the existing trusted web panel. Copy the server's one-time challenge into Android, confirm the device credential, copy the DER signature back and confirm with password. Two-minute expiry requires synchronized clocks. A candidate is not an authentication credential, and local software/hardware claims are not attestation. No private-key export, native token transfer or NFC access. Revoke from the Security page; the local key is not deleted automatically. After server revocation, use Delete local candidate key with explicit device confirmation; generate a new key and repeat the pilot. Local deletion is irreversible and cannot prove server revocation. Use isolated test accounts only. Real device acceptance remains pending.

### Presence test

After registering a realm-bound candidate in an isolated pilot, choose Phone presence test in Account Security. Copy the challenge to KEY → Candidate enrollment, choose Sign presence test (no authority), confirm Android screen-lock credentials and return the signature. Enrollment and presence use different protocols and cannot substitute for each other. No login, recovery or device command is authorized. Legacy candidate keys without a stored server realm must be revoked and replaced for this test.

### Delivered presence pilot

Select a registered Mobile Agent with a recent heartbeat in the web presence form. Open MCP on Android and enable reception. Tap the DarkIdentity presence request, confirm device credentials, and send the signed response. The app checks the exact request and target IDs, realm, account, fingerprint and expiry; no signature copy is required. The web page polls the result. Requires an existing candidate key on that phone; no background delivery, NFC or authority grants. Closing the request locally does not cancel the server record; it expires in two minutes.
