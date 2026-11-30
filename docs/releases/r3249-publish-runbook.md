# R3.2.49 — подписанный APK и общий релиз

Релиз публикуется в три явно запускаемых этапа с одним и тем же SHA ветки main. Вложенный вызов подписывающего workflow заменён передачей проверенного run ID. Подписывающий job по-прежнему выполняется в защищённом окружении android-release, секреты не передаются в общий job. Если main изменился, пересоберите кандидата; не используйте APK другого коммита.

1. Запустите Android signed release candidate с expected_sha, release_tag=v1.0.0-beta.7-r3.2.49 и согласованным android_version_code, превышающим версии ранее распространённых APK. Одобрите окружение, если GitHub требует подтверждения. Скачайте APK из артефакта и проверьте на реальном устройстве по mobile/android/README.md.
2. Запустите MysticEgo R3.2.49 signed candidate с тем же expected_sha и android_version_code, указав signed_android_run_id успешно завершившейся Android-сборки. previous_bundle_sha256 — независимо сверенный digest опубликованного MysticEgo_BETA7_R3.2.48.zip; на момент исправления f1ac4947afb4dabf985cb906a9194042db79380c0172373bc4b3eee347cc5d78. Учитывается фактический commit тега R3.2.48: 6b663ade1a0b7cce7e80e86f176adb6e99d5153a.
3. Только после успешного полного кандидата и проверки реального устройства, юридических и прочих условий распространения запустите Publish verified MysticEgo R3.2.49 с тем же expected_sha и android_version_code, candidate_run_id полного кандидата и device_acceptance=true. Подтвердите защищённое окружение. Workflow повторно сверит происхождение, manifest, 17 файлов, сертификат, package name и version; загрузит файлы в черновик, сверит опубликованные GitHub digest и только затем опубликует beta prerelease.

При ошибке публикации не перезапускайте вслепую: проверьте оставшийся черновик и наличие тега. Workflow не заменяет существующие файлы и не удаляет релизы. Не публикуйте неполный релиз.

После публикации прямой APK будет доступен по адресу https://github.com/ZeroFantom/MysticEgo/releases/download/v1.0.0-beta.7-r3.2.49/MysticEgo-Mobile-Android.apk без входа в GitHub. Контрольная сумма — SHA256SUMS-android.txt. Не считать ссылку рабочей, пока GitHub не подтвердил наличие asset.
