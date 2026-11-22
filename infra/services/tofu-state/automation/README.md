# @infra/service-tofu-state

Типизированные операции PostgreSQL для state OpenTofu. [Точка входа](./src/index.ts) экспортирует самостоятельную функцию `bootstrap`, тип `TofuStateBootstrapResult` и описание `service` с именем `tofu-state`.

`bootstrap` принимает контекст с абсолютным `rootDir` репозитория и последовательно:

1. Вызывает существующий [prepare.ps1](../prepare.ps1), который создаёт каталоги данных и секретов, а отсутствующий локальный файл `.env` копирует из шаблона.
2. Проверяет пароль через `Read-TofuStatePassword` из [credentials.ps1](../credentials.ps1), в том числе после создания пустого шаблона на первом запуске.
3. Запускает `tofu-state-postgres` через [отдельный Compose entry](../../../compose/compose.tofu-state.yaml) с `up -d --wait`.

Перед вызовом нужны PowerShell 7 (`pwsh`), Docker Compose и заполненный `POSTGRES_PASSWORD` в локальном файле `secrets/tofu-state/.env`. Если файла ещё нет, первый вызов создаёт пустой шаблон и завершается ошибкой до запуска контейнера. Пользователь вручную заполняет пароль из Bitwarden и повторяет вызов. Существующие секреты не перезаписываются, пароль не генерируется и не меняется.

Самостоятельный вызов после сборки пакетов:

```ts
import { bootstrap } from '@infra/service-tofu-state'

const result = await bootstrap({ rootDir: 'F:/infra' })
// { service: 'tofu-state-postgres', status: 'ready' }
```

Операция возвращает результат после успешного ожидания health check и выбрасывает ошибку при неудаче. Сообщение ошибки содержит этап и доступный код завершения, без вывода дочерних процессов и значений секретов. Импорт пакета не запускает операции.
