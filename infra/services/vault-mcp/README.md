# MCP для HashiCorp Vault

Сервис `vault-mcp` использует официальный [HashiCorp Vault MCP Server](https://github.com/hashicorp/vault-mcp-server) из образа `hashicorp/vault-mcp-server:0.2.0`, закреплённого по digest в [корневом Compose](../../../compose.yaml) и [модульном определении](../../compose/services/vault.yaml). Он обращается к Vault по `VAULT_ADDR=http://vault:8200` через внутреннюю сеть `vault-web`.

Streamable HTTP доступен по адресу [http://127.0.0.1:3003/mcp](http://127.0.0.1:3003/mcp), проверка процесса — на [/health](http://127.0.0.1:3003/health). Порт опубликован только на loopback хоста через сеть `vault-mcp-client`. Для операций с секретами нужны настроенный и открытый Vault и подходящий токен; запуск MCP этого доступа не выдаёт.

## Запуск, проверка и остановка

Подготовка каталога данных и совместный запуск приведены в [инструкции Vault](../vault/README.md). После запуска Vault команды из корня репозитория:

```powershell
docker compose --profile mcp up -d --no-deps --wait vault-mcp
docker compose --profile mcp ps vault-mcp
curl.exe http://127.0.0.1:3003/health
docker compose logs --tail 100 vault-mcp
docker compose --profile mcp stop vault-mcp
```

Для модульного Compose добавьте `-f infra/compose/compose.yaml` после `docker compose`. Docker healthcheck не задан: штатный scratch-образ не содержит shell или HTTP-клиента. `up --wait` ожидает состояние running; `/health` проверяет HTTP-процесс отдельно.

Необязательный файл [data/vault/mcp.env](../../../data/vault/mcp.env) не создаётся при развёртывании. В [.env.example](./.env.example) оставлено пустое поле `VAULT_TOKEN` для последующей ручной настройки пользователем. Инициализация, unseal, токены, политики, auth methods, secret engines и секреты автоматически не создаются. Клиентские подключения, включая Codex, автоматически не добавляются.

Контейнер работает от пользователя `65532:65532`, с файловой системой только для чтения, временным `/tmp`, без capabilities и с `no-new-privileges`.
