# E2E-проверки браузерного доступа

[browser-smoke.py](./browser-smoke.py) проверяет HTTPS, вход Authentik,
защищённый доступ Dagu и Infisical, cookies и отказ в доступе. При наличии
bootstrap-токена Authentik тест создаёт временного пользователя для отрицательных
проверок и затем удаляет его. Сценарий запускается отдельно от обычного старта
стенда.

Тестовый образ описан в [Dockerfile.verify](./Dockerfile.verify); его build context
содержит только браузерные E2E-проверки. [Compose](../../../../compose.yaml)
подключает публичный CA, тесты и bootstrap credentials в режиме чтения. Пути
в контейнере сохраняются: `/checks/browser-smoke.py`, `/state`,
`/run/infra-pki/trust/root_ca.crt`. Изменения доверия выполняются только внутри
одноразового проверочного контейнера.

Запуск из корня репозитория, после готовности рабочего стенда:

```powershell
docker compose --profile verification build security-verify
docker compose --profile verification run --rm --no-deps security-verify
```

Безопасный итог сохраняется в
[data/security/browser-summary.json](../../../../data/security/browser-summary.json).
Сценарий не сохраняет credentials, токены, cookies, traces, HAR, снимки страниц
или скриншоты. Проверки маршрутизации и цепочки TLS без браузера находятся в
[tests/integration/https/](../../integration/https/README.md).
