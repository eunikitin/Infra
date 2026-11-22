# HashiCorp Vault

Vault работает в Docker на официальном образе `hashicorp/vault:2.2.2`, закреплённом по digest в [корневом Compose](../../../compose.yaml) и [модульном определении](../../compose/services/vault.yaml). Интерфейс доступен по адресу [https://vault.lan/ui/](https://vault.lan/ui/); HTTPS завершается на nginx. Локальное имя и доверие CA пользователь добавляет вручную по [общей инструкции](../../README.md).

Развёртывание запускает сервер с [минимальной конфигурацией](../../environment/vault/vault.hcl), подключённой обоими вариантами Compose только для чтения, и постоянным хранилищем Raft. Инициализация, unseal, токены, политики, auth methods, secret engines и секреты автоматически не создаются. При первом запуске ожидаются `initialized=false` и `sealed=true`.

## Запуск и остановка

Из корня репозитория при уже работающих nginx и локальном CA:

```powershell
New-Item -Force -ItemType Directory data/vault/raft
docker compose --profile mcp up -d --no-deps --wait vault vault-mcp
docker compose --profile mcp ps vault vault-mcp
docker compose --profile mcp stop vault-mcp vault
```

Для модульного Compose добавьте `-f infra/compose/compose.yaml` после `docker compose`. Профиль `mcp` включает [MCP-сервер](../vault-mcp/README.md); Vault входит в основной стек. Команда остановки сохраняет данные.

## Проверка и данные

Проверка API без изменения системного `hosts`:

```powershell
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve vault.lan:443:127.0.0.1 https://vault.lan/v1/sys/health
curl.exe http://127.0.0.1:3003/health
docker compose logs --tail 100 vault vault-mcp
```

До инициализации Vault возвращает HTTP 501 на `/v1/sys/health`; после инициализации в состоянии sealed — HTTP 503. Docker healthcheck проверяет доступность процесса и допускает оба состояния. Статус `healthy` не подтверждает, что хранилище настроено или открыто.

Для UI Vault 2.2.2 в [маршруте nginx](../../nginx/conf.d/services.conf) включены запрос gzip к upstream и распаковка для клиентов без gzip: это обходит ошибочный `Content-Length` при добавлении CSP nonce в HTML. Параметры и состояние самого Vault не меняются.

Постоянное состояние хранится в [data/vault/raft/](../../../data/vault/raft/). Файл [data/vault/mcp.env](../../../data/vault/mcp.env) необязателен и при развёртывании не создаётся. Последующую настройку Vault и доступа к нему пользователь выполняет вручную; подключения MCP-клиентов автоматически не добавляются.
