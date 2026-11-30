# Виджеты MysticEgo для Plasma 6

Виджеты открывают официальные HTTPS-страницы Audit и Orchestra в обычном браузере. Они работают как ярлыки. Вводить учётные данные в виджет не требуется.

## Установка

Из корня репозитория выполните `bash desktop/plasma/install.sh` от имени текущего пользователя. Откройте режим редактирования Plasma, выберите «Добавить виджеты» и найдите Audit или Orchestra.

Проверьте открытие ссылки, масштабирование и управление с клавиатуры в сеансе Plasma 6. Данные в реальном времени и выбор независимой студии запланированы. Поддержка Plasma 5 отсутствует.

## Удаление

```sh
kpackagetool6 --type Plasma/Applet --remove ru.isdarkline.mysticego.audit
kpackagetool6 --type Plasma/Applet --remove ru.isdarkline.mysticego.orchestra
```
