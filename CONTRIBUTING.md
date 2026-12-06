# Разработка MysticEgo

Разработку ведём в [постоянных функциональных ветках](docs/branch-policy.md). Перед изменениями сверьте состояние с main, используйте отдельную рабочую директорию и отправляйте проверенный набор изменений в main через pull request.

## Проверка изменений

- Для .NET запустите `dotnet build MysticEgo.Distributed.slnx`.
- Для веб-интерфейса запустите `npm ci --prefix frontend` и `npm run build --prefix frontend`.
- В pull request укажите результат проверки и образы Windows или Linux, на которых запускали сборку.
