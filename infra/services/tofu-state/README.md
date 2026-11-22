# PostgreSQL для state OpenTofu

Отдельный PostgreSQL 18 предназначен для state OpenTofu. Контейнер `tofu-state-postgres` доступен только в Docker-сети `infra_tofu-state`, без публикации порта на хост. Каноническое определение сервиса — [tofu-state.yaml](../../compose/services/tofu-state.yaml); отдельный [Compose entry](../../compose/compose.tofu-state.yaml) запускает его без остальных сервисов. Профиль `tofu-state` исключает БД из обычного запуска всех сервисов; явное указание `tofu-state-postgres` в команде ниже включает её. Отсутствие локального файла пароля не мешает чтению общего Compose-конфига.

Требуется Docker Compose 2.30.0 или новее: с этой версии поддерживается [`env_file.format: raw`](https://docs.docker.com/reference/compose-file/services/#format).

Из корня репозитория:

```powershell
./infra/services/tofu-state/prepare.ps1
```

Скрипт создаёт каталог данных и первоначальный локальный `secrets/tofu-state/.env` с пустым `POSTGRES_PASSWORD`. Пользователь вручную заполняет значение из Bitwarden; автоматического чтения Bitwarden и генерации пароля нет. [Шаблон](./.env.example) хранится в Git, локальный файл исключён из Git целиком вместе с каталогом `secrets/`.

Значение задаётся одной строкой `POSTGRES_PASSWORD=...`, без пробелов и кавычек. Символы `$` и `#` передаются буквально благодаря `env_file.format: raw`. Файл допускает только эту единственную переменную и отдельные строки комментариев. После заполнения:

```powershell
./infra/services/tofu-state/prepare.ps1
docker compose -f infra/compose/compose.tofu-state.yaml up -d --wait tofu-state-postgres
```

После первого явного запуска политика `restart: unless-stopped` поднимает БД при перезапуске Docker; ручная остановка сохраняется. Имя БД и роль — `opentofu`. Роль создаётся стандартным entrypoint PostgreSQL как superuser выделенного экземпляра. Другие приложения этот экземпляр не используют. Пароль поступает в окружение контейнера; пользователи с доступом к Docker могут прочитать его через Docker API.

Данные находятся в `data/tofu-state/postgres/`; для PostgreSQL 18 смонтирован весь `/var/lib/postgresql` согласно [инструкции официального образа](https://hub.docker.com/_/postgres). Логи идут в stdout/stderr и сохраняются Docker с ротацией `json-file`: 5 МБ, 2 файла. Файловый `logs/` сервисом не используется.

Переменные инициализации действуют только на пустой каталог данных. Изменение `POSTGRES_PASSWORD` в локальном файле не меняет пароль существующей роли: ротация требует отдельной операции в БД и согласованного обновления клиентов.

Проверено 22 ноября 2026 года: PostgreSQL `18.7` запущен, контейнер `healthy`, вход роли `opentofu` в БД `opentofu` с паролем по Docker TCP успешен. Подтверждены единственная сеть `infra_tofu-state`, отсутствие опубликованных портов и bind mount `data/tofu-state/postgres/`.

Использование PostgreSQL backend, передача пароля исполнителю и команды OpenTofu описаны в [инструкции OpenBao stack](../../environment/openbao/stacks/base/README.md). Данные БД содержат state с секретными значениями. Постоянный каталог не заменяет резервную копию; регулярное резервирование и проверка восстановления БД пока не внедрены.
