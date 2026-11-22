# MCP для OpenBao

Сервис `openbao-mcp` использует официальный [HashiCorp Vault MCP Server](https://github.com/hashicorp/vault-mcp-server) из образа `hashicorp/vault-mcp-server:0.2.0`, закреплённого по digest в [корневом Compose](../../../compose.yaml) и [модульном определении](../../compose/services/openbao.yaml). Он обращается к совместимому с Vault API OpenBao по `VAULT_ADDR=http://openbao:8200`. Собственной сборки или адаптера нет.

Streamable HTTP доступен по адресу [http://127.0.0.1:3002/mcp](http://127.0.0.1:3002/mcp), проверка процесса — на [/health](http://127.0.0.1:3002/health). Сервер предоставляет 16 инструментов для KV, mounts и PKI. Доступность протокола и каталога инструментов не подтверждает доступ к секретам: для операций нужны настроенный и открытый OpenBao и подходящий токен.

## Запуск без настройки доступа

Сервис включается профилем `mcp`; команды запуска OpenBao и MCP приведены в [инструкции OpenBao](../openbao/README.md). Для проверки MCP из корня репозитория:

```powershell
docker compose --profile mcp ps openbao-mcp
curl.exe http://127.0.0.1:3002/health
```

Docker healthcheck не задан: штатный scratch-образ не содержит shell или HTTP-клиента. `docker compose up --wait` ожидает состояние running этого контейнера; отдельный запрос `/health` проверяет его HTTP-процесс.

Файл [data/openbao/mcp.env](../../../data/openbao/mcp.env) необязателен и при развёртывании не создаётся. В [.env.example](./.env.example) оставлено пустое поле `VAULT_TOKEN` для последующего ручного заполнения пользователем. Infra не инициализирует и не открывает OpenBao, не создаёт токены, политики, auth methods, secret engines или секреты. Клиентские подключения, включая Codex, автоматически не добавляются.

## Сети и права контейнера

Внутренняя сеть `openbao-web` соединяет MCP с OpenBao. Сеть `openbao-mcp-client` без `internal` обеспечивает публикацию порта только на loopback хоста: `127.0.0.1:3002`, внутри контейнера используется порт `8080`. Транспорт задан переменными `TRANSPORT_MODE=streamable-http`, `TRANSPORT_HOST=0.0.0.0`, `TRANSPORT_PORT=8080`.

Контейнер работает от пользователя `65532:65532`, с файловой системой только для чтения, временным `/tmp`, без capabilities и с `no-new-privileges`. Права операций OpenBao определяются переданным токеном; сам запуск контейнера их не выдаёт.
