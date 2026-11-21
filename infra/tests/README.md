# Проверки инфраструктуры

Тесты проверяют реализацию Infra и запускаются отдельно от штатного [сценария запуска](../https.ps1). Общая структура и этап переноса описаны в [STRUCTURE.md](../STRUCTURE.md).

| Каталог | Назначение |
| --- | --- |
| [unit/bootstrap/](./unit/bootstrap/) | Начальная подготовка Authentik на искусственных данных: сохранение секретов и отказ при неполном состоянии. |
| [integration/pki/](./integration/pki/) | Временный CA в одноразовом Docker-контейнере: выдача, ограничения, обновление и восстановление сертификатов. |
| [integration/https/](./integration/https/) | HTTPS-маршруты, доверие приложений и автоматическое применение нового сертификата nginx. |
| [e2e/access/](./e2e/access/) | Вход Authentik, доступ Dagu и Secure cookies; защита шлюза Dagu/Infisical и чтение состояния ручной настройки Infisical без локального входа. |
| [e2e/windmill/](./e2e/windmill/) | Настоящее временное Python-задание Windmill с проверкой доверия CA. |

Из корня репозитория:

```powershell
./infra/tests/unit/bootstrap/test.ps1
./infra/tests/integration/https/verify.ps1
docker compose --profile verification run --rm --no-deps tls-verify
docker compose --profile verification build security-verify
docker compose --profile verification run --rm --no-deps security-verify
```

Проверки PKI, принудительного обновления и задания Windmill запускаются по инструкциям соответствующих каталогов. Проверка обновления намеренно выпускает новую серверную пару; браузерный сценарий создаёт и удаляет собственного временного пользователя. Сводки сохраняются в [data/security/](../../data/security/) без содержимого credentials.

Браузерный сценарий не создаёт администратора, проекты и секреты Infisical и не
входит в Infisical: начальная настройка выполняется пользователем вручную.

Все сервисные и браузерные проверки выполняются в Docker. Unit-проверки PowerShell работают с временными файлами и не запускают сервисы. Unit-тесты Python-кода Authentik пока остаются рядом с ним и будут перенесены следующим этапом. Проверки удалённых API-bootstrap и доставки demo-секрета Infisical больше не входят в набор тестов.
