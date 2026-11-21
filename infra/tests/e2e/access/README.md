# E2E-проверки браузерного доступа

[browser-smoke.py](./browser-smoke.py) проверяет HTTPS, вход Authentik,
защищённый доступ Dagu, Secure cookies Authentik и Dagu и отказ в доступе к
Dagu и Infisical для анонимного или недопущенного пользователя. При наличии
bootstrap-токена Authentik тест создаёт временного пользователя для отрицательных
проверок и затем удаляет его. Сценарий запускается отдельно от обычного старта
стенда.

Infisical настраивается вручную. После входа в Authentik тест только открывает
его страницу и читает `GET /api/v1/admin/config`, фиксируя, завершена ли начальная
настройка. Оба состояния допустимы. Тест не заполняет формы Infisical, не создаёт
и не использует локального администратора, не выбирает организацию и не ожидает
demo-проекта или секрета. Запросы страницы Infisical, кроме GET/HEAD/OPTIONS,
блокируются. Из файла bootstrap credentials используется только секция Authentik.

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
