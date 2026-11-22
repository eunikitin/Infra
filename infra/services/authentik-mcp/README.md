# MCP для Authentik

Сервис `authentik-mcp` использует образ проекта [samik081/mcp-authentik](https://github.com/samik081/mcp-authentik) `ghcr.io/samik081/mcp-authentik:0.9.0`. Он работает в Docker рядом с Authentik и предоставляет HTTP MCP по адресу [http://127.0.0.1:3000/](http://127.0.0.1:3000/). Проверка готовности доступна на [/health](http://127.0.0.1:3000/health).

Сервис включён в профиль `mcp` и при обычном запуске инфраструктуры не стартует. Перед его запуском Authentik должен быть готов, а API token — создан пользователем вручную. Infra не создаёт учётные записи, токены или настройки Authentik.

## Ручная подготовка токена

1. Войдите в интерфейс администратора [Authentik](https://authentik.lan/).
2. Откройте **Directory → Tokens and App passwords** и создайте токен для выбранной учётной записи с intent **api**.
3. Скопируйте [.env.example](./.env.example) в [data/authentik/mcp.env](../../../data/authentik/mcp.env). Если файл уже существует, отредактируйте его, сохранив текущие параметры.
4. Вставьте сам ключ токена в `AUTHENTIK_TOKEN`. Имя или идентификатор токена вместо ключа не подходит. Файл исключён из Git; токен не выводите в терминал, чат или журналы.

Права API определяются учётной записью, которой принадлежит токен. `AUTHENTIK_ACCESS_TIER` по умолчанию равен `full`: MCP предоставляет инструменты чтения и изменения в пределах этих прав. Для работы только с чтением задайте `AUTHENTIK_ACCESS_TIER=read-only`.

## Запуск

Из корня репозитория после готовности Authentik и заполнения env-файла:

```powershell
docker compose --profile mcp up -d --no-deps --wait authentik-mcp
docker compose --profile mcp ps authentik-mcp
curl.exe http://127.0.0.1:3000/health
```

Для модульного Compose:

```powershell
docker compose -f infra/compose/compose.yaml --profile mcp up -d --no-deps --wait authentik-mcp
docker compose -f infra/compose/compose.yaml --profile mcp ps authentik-mcp
```

Команды запускают только MCP-сервис; Authentik предварительно должен иметь состояние `healthy`. После изменения токена или access tier пересоздайте контейнер той же командой запуска с добавлением `--force-recreate`.

## Подключение и границы доступа

Контейнер подключён к двум сетям: внутренняя `authentik-web` служит для обращений к `AUTHENTIK_URL=http://authentik:9000`, а `authentik-mcp-client` без `internal` обеспечивает публикацию порта для локального клиента. При единственной внутренней сети Docker не публикует этот порт на хосте. Для MCP задан `MCP_ALLOWED_HOSTS=localhost,127.0.0.1,authentik-mcp`; наружу HTTP опубликован только на `127.0.0.1:3000`.

Собственной авторизации HTTP endpoint у MCP-сервиса нет. Подключившийся локальный клиент получает инструменты с правами сохранённого API token и выбранным access tier.

## Подключение Codex

Подключение `authentik` задано в проектном [.codex/config.toml](../../../.codex/config.toml): URL `http://127.0.0.1:3000/`, `startup_timeout_sec=30`, `tool_timeout_sec=60`. Секреты в конфигурацию Codex не передаются; API token остаётся в env-файле контейнера.

Для существующей сессии перезапустите расширение Codex через **Restart extension** в меню MCP servers, затем проверьте наличие сервера `authentik` и его инструментов. Проектная конфигурация применяется в доверенном проекте. Порядок подключения и перезапуска описан в [официальной документации OpenAI](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
