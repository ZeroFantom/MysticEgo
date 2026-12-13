# Тестовый пакет Orchestra и Auth для Ubuntu 24.04 x86-64

В артефакте GitHub Actions лежат две автономные сборки .NET, панели Orchestra и Audit и запуск для отдельного тестового VPS. Исходный коммит записан в SOURCE_SHA. Внешний HTTPS-домен и VPS предоставляет оператор стенда.

CloudDesk R3.2.44 при установке Orchestra выбирает из GitHub Releases опубликованный полный архив. Для этого пакета создайте выделенный VPS штатным CloudDesk и передайте архив по SSH. Стадия запуска выполняется вручную. Используйте пустой тестовый хост и отдельное DNS-имя. Команда запуска слушает только loopback.

## Получение на Kubuntu

Подставьте номер успешного запуска **Orchestra and Auth lab preview** на нужном коммите и полный SHA головы PR. Проверьте SHA и состояние запуска, затем скачайте артефакт в пустой каталог.

```bash
repo=ZeroFantom/MysticEgo
sha=ПОЛНЫЙ_SHA_PR
run=НОМЕР_УСПЕШНОГО_ЗАПУСКА
test "$(gh api "repos/$repo/actions/runs/$run" --jq '[.path,.head_sha,.conclusion]|join(" ")')" = ".github/workflows/server-lab-preview.yml $sha success"
gh run download "$run" --repo "$repo" --name "orchestra-auth-preview-$sha" --dir "preview-$sha"
cd "preview-$sha"
test "$(cat SOURCE_SHA)" = "$sha"
sha256sum -c SHA256SUMS
```

Сверьте SHA-256 архива с отдельной строкой в Summary этого запуска. Передайте архив и SHA256SUMS на VPS, повторите `sha256sum -c SHA256SUMS` перед распаковкой. Распакуйте с `tar -xzf orchestra-auth-linux-x64.tar.gz` в отдельный каталог. На VPS требуются OpenSSL, flock, ca-certificates и обычные системные зависимости .NET для Ubuntu. Среда .NET включена в сборку.

## Запуск

Под отдельным обычным пользователем в каталоге распакованного пакета выполните:

```bash
./run.sh https://ИМЯ-ТЕСТОВОГО-ДОМЕНА "$PWD/state"
```

Для фонового запуска под этим пользователем также подходит `systemd-run --user --unit=mysticego-preview --property=Restart=on-failure -- "$PWD/run.sh" "https://$domain" "$PWD/state"` при работающем user manager. Данные SQLite и ключ JWT сохраняются в закрытом каталоге состояния. Локальный сертификат Auth действует два дня и заменяется при перезапуске. Остановка foreground-команды через Ctrl+C или остановка юнита завершает оба процесса.

На выделенном домене настройте TLS-терминацию с доверенным Android сертификатом. Для свежего Caddy достаточно блока:

```caddy
lab.example.org {
    reverse_proxy 127.0.0.1:5500
}
```

Проверяйте публичный `/health/live`, `/api/auth/audit/registration-documents`, `/audit-portal/assistant` и вход с временной синтетической учётной записью. Сравните UUID Orchestra с ответом локального `http://127.0.0.1:5500/health/live`. Укажите тот же HTTPS origin при сборке лабораторного Android APK. Для содержательного ответа ассистента требуется отдельно настроенный модельный сервис. Проверка CI выполняет регистрацию, вход, чтение персональной истории, выход и отказ при повторном использовании токена. Расходов Timeweb workflow не создаёт.
