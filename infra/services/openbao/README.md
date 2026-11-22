# OpenBao

OpenBao работает в Docker на штатном образе `quay.io/openbao/openbao:2.7.3`, закреплённом по digest в [корневом Compose](../../../compose.yaml) и [модульном определении](../../compose/services/openbao.yaml). Интерфейс доступен по адресу [https://openbao.lan/ui/](https://openbao.lan/ui/); HTTPS завершается на nginx. Имя и доверие локальному CA пользователь добавляет вручную по [общей инструкции](../../README.md).

Развёртывание только запускает сервер с [минимальной конфигурацией](../../environment/openbao/openbao.hcl), подключённой обоими вариантами Compose только для чтения, и постоянным хранилищем Raft. Инициализация, unseal, учётные записи, токены, auth methods, secret engines, политики и секреты автоматически не создаются. При первом запуске ожидаются `initialized=false` и `sealed=true`.

## Запуск

Из корня репозитория при уже работающих nginx и локальном CA:

```powershell
New-Item -Force -ItemType Directory data/openbao/raft
docker compose --profile mcp up -d --no-deps --wait openbao openbao-mcp
docker compose --profile mcp ps openbao openbao-mcp
```

Для модульного Compose:

```powershell
New-Item -Force -ItemType Directory data/openbao/raft
docker compose -f infra/compose/compose.yaml --profile mcp up -d --no-deps --wait openbao openbao-mcp
docker compose -f infra/compose/compose.yaml --profile mcp ps openbao openbao-mcp
```

Команды запускают OpenBao и [MCP-сервер](../openbao-mcp/README.md), сохраняя остальные сервисы стенда. Профиль `mcp` нужен для MCP; сам OpenBao входит в основной стек. Команды не выполняют первоначальную настройку OpenBao.

## Проверка и данные

Проверка публичного API без изменения системного `hosts`:

```powershell
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve openbao.lan:443:127.0.0.1 https://openbao.lan/v1/sys/health
curl.exe http://127.0.0.1:3002/health
docker compose logs --tail 100 openbao openbao-mcp
```

До инициализации OpenBao штатно возвращает HTTP 501 на `/v1/sys/health`; после инициализации в состоянии sealed — HTTP 503. Docker healthcheck проверяет доступность процесса и допускает оба состояния. Статус `healthy` не означает, что хранилище уже настроено или открыто. MCP проверяется отдельно через `/health`, поскольку его штатный образ не содержит утилит для Docker healthcheck.

Постоянное состояние хранится в [data/openbao/raft/](../../../data/openbao/raft/). Остановка контейнера не удаляет его. При последующей ручной инициализации ключи unseal и учётные данные необходимо сохранять отдельно от репозитория; Infra их не создаёт и не сохраняет.
