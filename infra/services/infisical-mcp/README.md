# MCP для Infisical

Сервис `infisical-mcp` собирается в Docker как `infra-infisical-mcp:local` из официального [Infisical MCP Server](https://github.com/Infisical/infisical-mcp-server/tree/505cf21640de1fc9521ec242891ea41714b6e332) (`@infisical/mcp@0.1.0`) и [supergateway](https://github.com/supercorp-ai/supergateway/tree/v4.2.2) (`4.2.2`). Gateway переводит stdio MCP в Streamable HTTP по адресу [http://127.0.0.1:3001/mcp](http://127.0.0.1:3001/mcp).

Сервис включён в профиль `mcp` и при обычном запуске инфраструктуры не стартует. Перед его запуском Infisical должен быть готов, а Machine Identity с Universal Auth — создана пользователем вручную. Infra не создаёт аккаунты, машинные учётные записи, проекты или секреты через API.

## Ручная подготовка доступа

1. Завершите [первоначальную настройку Infisical](../infisical/README.md) и войдите в [его интерфейс](https://infisical.lan/).
2. Создайте Machine Identity, включите для неё Universal Auth и получите Client ID и Client Secret. Назначьте identity необходимые права организации и доступ к нужным проектам.
3. Скопируйте [.env.example](./.env.example) в [data/infisical/mcp.env](../../../data/infisical/mcp.env). Если файл уже существует, отредактируйте его, сохранив текущие параметры.
4. Заполните `INFISICAL_UNIVERSAL_AUTH_CLIENT_ID` и `INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET`. Файл исключён из Git; credentials не выводите в терминал, чат или журналы.

Пример использует `universal-auth`, включает все инструменты и возвращает значения секретов без маскирования. Для работы только с чтением задайте `INFISICAL_ENABLED_TOOLS=list-projects,list-secrets,get-secret,list-folders`; для маскирования значений — `INFISICAL_MASK_SECRET_VALUES=true`. Реальные права доступа определяются Machine Identity в Infisical; выбор инструментов сам по себе не меняет её роли.

Gateway запущен с `--logLevel none`, поскольку его подробные RPC-журналы могут содержать значения секретов. Этот режим также подавляет stderr дочернего MCP, поэтому локальный `INFISICAL_AUDIT_LOG` в примере отключён. Серверный аудит самого Infisical настраивается независимо.

## Запуск

Из корня репозитория после готовности Infisical и заполнения env-файла:

```powershell
docker compose --profile mcp up -d --no-deps --build --wait infisical-mcp
docker compose --profile mcp ps infisical-mcp
curl.exe http://127.0.0.1:3001/health
```

Для модульного Compose:

```powershell
docker compose -f infra/compose/compose.yaml --profile mcp up -d --no-deps --build --wait infisical-mcp
docker compose -f infra/compose/compose.yaml --profile mcp ps infisical-mcp
```

Команды запускают только MCP-сервис; Infisical предварительно должен иметь состояние `healthy`. После изменения credentials или параметров доступа пересоздайте контейнер той же командой запуска с добавлением `--force-recreate`.

## Подключение и границы доступа

Внутренняя сеть `infisical-web` служит для обращений к `INFISICAL_HOST_URL=http://infisical:8080`, закреплённому в Compose. Сеть `infisical-mcp-client` без `internal` обеспечивает публикацию порта для локального клиента. HTTP опубликован только на `127.0.0.1:3001`, внутри контейнера используется порт `3000`. Сервис работает от непривилегированного пользователя с файловой системой только для чтения и временным `/tmp`.

Собственной авторизации HTTP endpoint у MCP-сервиса нет. Подключившийся локальный клиент получает включённые инструменты с правами сохранённой Machine Identity, включая чтение значений секретов и изменения при соответствующих разрешениях.

Проверка [/health](http://127.0.0.1:3001/health) проверяет `initialize` и `ping` stdio MCP. Она и `tools/list` подтверждают готовность протокола, но не выполняют Universal Auth login и не проверяют права API. Для реального доступа нужны вручную подготовленные credentials и разрешения Infisical.

## Подключение Codex

Подключение `infisical` задано в проектном [.codex/config.toml](../../../.codex/config.toml): URL `http://127.0.0.1:3001/mcp`, `startup_timeout_sec=30`, `tool_timeout_sec=120`. Credentials остаются в env-файле контейнера.

Для существующей сессии перезапустите расширение Codex через **Restart extension** в меню MCP servers, затем проверьте наличие сервера `infisical` и его инструментов. Проектная конфигурация применяется в доверенном проекте; порядок подключения описан в [официальной документации OpenAI](https://developers.openai.com/codex/mcp).
