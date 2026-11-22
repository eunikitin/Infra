# Проверки инфраструктуры

Тесты проверяют реализацию Infra и запускаются отдельно от штатного [сценария запуска](../https.ps1). Общая структура и этап переноса описаны в [STRUCTURE.md](../STRUCTURE.md).

| Каталог | Назначение |
| --- | --- |
| [integration/pki/](./integration/pki/) | Временный CA в одноразовом Docker-контейнере: выдача, ограничения, обновление и восстановление сертификатов. |
| [integration/https/](./integration/https/) | HTTPS-маршруты, доверие приложений и автоматическое применение нового сертификата nginx. |
| [e2e/access/](./e2e/access/) | Защита шлюза Dagu без сессии и чтение страницы и состояния настройки Infisical без Authentik; при явно переданной тестовой учётной записи — вход Authentik, доступ Dagu и Secure cookies. |
| [e2e/windmill/](./e2e/windmill/) | Настоящее временное Python-задание Windmill с проверкой доверия CA. |

Из корня репозитория. Перед полными `tls-verify` и `security-verify` вручную настройте Authentik gateway Dagu: `tls-verify` требует HTTP 302 в Authentik для Dagu и до настройки provider, application и встроенного outpost может завершаться ошибкой. Infisical проверяется с собственной авторизацией, без сессии Authentik и независимо от тестовой учётной записи.

```powershell
./infra/tests/integration/https/verify.ps1
docker compose --profile verification run --rm --no-deps tls-verify
docker compose --profile verification build security-verify
docker compose --profile verification run --rm --no-deps security-verify
```

Проверки PKI, принудительного обновления и задания Windmill запускаются по инструкциям соответствующих каталогов. Проверка обновления намеренно выпускает новую серверную пару. Сводки сохраняются в [data/security/](../../data/security/) без содержимого credentials.

Браузерный сценарий не создаёт пользователей Authentik, не меняет его настройки,
не создаёт администратора, проекты и секреты Infisical и не входит в Infisical.
Начальная настройка обоих сервисов выполняется пользователем вручную.

Все сервисные и браузерные проверки выполняются в Docker. Проверки удалённых скриптов настройки Authentik и Infisical и доставки demo-секрета больше не входят в набор тестов. После сброса Authentik браузерные проверки Dagu требуют ручной настройки gateway; ответы 5xx не считаются успешной проверкой защиты. Чтение страницы и состояния настройки Infisical выполняется без Authentik.
