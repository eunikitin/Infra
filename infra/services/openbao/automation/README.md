# @infra/service-tofu-state

Типизированные операции PostgreSQL для state OpenTofu. [Точка входа](./src/index.ts) экспортирует самостоятельную функцию `bootstrap`, тип `TofuStateBootstrapResult` и описание `service` с именем `tofu-state`.

`bootstrap` принимает контекст с абсолютным `rootDir` репозитория и выполняет следующие шаги.

1. Создаёт каталоги данных и секретов. Если локальный файл `secrets/tofu-state/.env` отсутствует, копирует шаблон. [Шаблон .env](../.env.example)
2. Проверяет, что файл содержит ровно одно присваивание `POSTGRES_PASSWORD=...` с непустым буквальным значением. Допускаются пустые строки и отдельные строки комментариев.

Если файла `.env` ещё нет, первый вызов создаёт его с пустым `POSTGRES_PASSWORD` и сообщает об ошибке проверки. Заполните пароль вручную из Bitwarden и повторите вызов.

Самостоятельный вызов после сборки пакетов:

```ts
import { bootstrap } from '@infra/service-tofu-state'

const result = await bootstrap({ rootDir: 'F:/infra' })
// { service: 'tofu-state', status: 'prepared' }
```

Команда запуска PostgreSQL приведена в инструкции сервиса. [Запуск PostgreSQL](../README.md)
