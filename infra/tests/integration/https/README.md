# Интеграционные проверки HTTPS

Проверки используют работающий стенд из [Compose](../../../../compose.yaml).
Конфигурация CA и его штатный жизненный цикл находятся в
[services/step-ca/](../../../services/step-ca/README.md).

Контейнеры приложений получают только публичный каталог `data/pki/trust/` в
`/run/infra-pki/trust/` с `read_only: true`. Ключи CA и серверные ключи в этот
каталог не попадают. `pki-init` создаёт объединённый `ca-bundle.crt` из системных
публичных корней своего закреплённого образа и локального `root_ca.crt`.

| Переменная | Значение | Клиенты |
| --- | --- | --- |
| `SSL_CERT_FILE` | `/run/infra-pki/trust/ca-bundle.crt` | Python ssl/httpx, Go, OpenSSL, rustls-native-certs |
| `REQUESTS_CA_BUNDLE` | `/run/infra-pki/trust/ca-bundle.crt` | Python requests |
| `CURL_CA_BUNDLE` | `/run/infra-pki/trust/ca-bundle.crt` | curl |
| `GIT_SSL_CAINFO` | `/run/infra-pki/trust/ca-bundle.crt` | Git HTTPS |
| `NODE_EXTRA_CA_CERTS` | `/run/infra-pki/trust/root_ca.crt` | Node.js; расширяет встроенные корни |
| `DENO_CERT` | `/run/infra-pki/trust/root_ca.crt` | Deno в Windmill |
| `DENO_TLS_CA_STORE` | `system,mozilla` | Deno; сохраняет публичные корни |

Переопределять штатные entrypoint образов и пересобирать образы приложений для
этого не требуется. Запущенные приложения нужно пересоздать после замены
корневого CA: Node читает дополнительные корни только при запуске, а Go и другие
клиенты могут кэшировать доверие. Продление серверного сертификата под тем же
корнем пересоздания приложений не требует.

Windmill очищает окружение запускаемых заданий. Поэтому у worker задан
`WHITELIST_ENVS` только с перечисленными публичными CA-переменными, а
`PY_INDEX_CERT` передаёт bundle установщику Python-зависимостей. Пароли и токены
через этот allowlist не передаются.

Проверка на запущенном стенде из корня репозитория:

```powershell
./infra/tests/integration/https/verify.ps1
```

Проверка автоматического применения нового сертификата к работающему nginx:

```powershell
./infra/tests/integration/https/renewal-smoke.ps1
```

Она принудительно выпускает новую серверную пару, дожидается смены сертификата
в настоящем TLS-соединении и проверяет, что корень и контейнер nginx сохранились.
Безопасный итог сохраняется в
[data/security/tls-renewal-summary.json](../../../../data/security/tls-renewal-summary.json).

Проверка использует `docker compose exec` и настройки доверия самих сервисов.
Python и Node устанавливают TLS-соединение с локальным именем, отвергают чужое
имя и пустое хранилище доверия. Дополнительно проверяются установленные Python
requests/httpx, curl и Go SystemCertPool внутри образа Windmill. HTTP-статус
приложения не влияет на результат: доступ может требовать авторизации.

[tls-smoke.py](./tls-smoke.py) проверяет цепочку и все локальные имена,
перенаправления HTTP, health-адреса, защиту Dagu через Authentik, штатную страницу
и публичный `GET /api/v1/admin/config` Infisical без сессии Authentik,
ожидая HTTP 200 от страницы и API, заглушки будущих сервисов,
отказ для неверного имени и недоверенного CA. Он требует HTTP 302 в Authentik
для Dagu. После сброса Authentik сначала вручную настройте provider,
application и встроенный outpost Dagu: до этого `tls-verify` может завершаться
ошибкой, даже если сама цепочка TLS исправна. Запуск из корня репозитория после
[ручной настройки gateway](../../../README.md#authentik-ручная-настройка):

```powershell
docker compose --profile verification run --rm --no-deps tls-verify
```

Полный сценарий запуска настоящего Python-задания выделен в
[E2E-проверки Windmill](../../e2e/windmill/README.md), браузерные проверки входа и
доступа — в [E2E-проверки доступа](../../e2e/access/README.md).

Настройки покрывают перечисленные стандартные клиенты. Программы с собственным
явно заданным набором CA (например, Java truststore, отдельные Rust-клиенты
только с webpki roots или Python-клиенты с `trust_env=False`) требуют настройки
в соответствующей программе. Проверка TLS остаётся включённой.

Источники: [Node.js](https://nodejs.org/api/cli.html#node_extra_ca_certsfile),
[Go SystemCertPool](https://pkg.go.dev/crypto/x509#SystemCertPool),
[HTTPX](https://www.python-httpx.org/environment_variables/#ssl_cert_file),
[Requests](https://requests.readthedocs.io/en/latest/user/advanced/#ssl-cert-verification),
[Deno](https://docs.deno.com/runtime/reference/env_variables/#special-environment-variables),
[Windmill](https://www.windmill.dev/docs/advanced/self_host#self-signed-certificates).
