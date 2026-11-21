# Infisical: локальный vault и доставка тестового секрета в Dagu

Infisical `v0.167.14` работает только в Docker с PostgreSQL `16.15-trixie` и Redis `7.4.7-alpine`. Все три Docker tags проверены 21 ноября 2026 года. Внешний адрес — `https://infisical.lan`; весь origin защищается Authentik через nginx. После Authentik сохраняется **собственный вход Infisical**: нативный платный SSO не включён. Машинные клиенты обращаются к `http://infisical:8080` по внутренней Docker-сети и используют Universal Auth, независимо от браузера и IdP.

Это прототип с HTTPS на nginx, опубликованном только на loopback хоста. Доверие локальному CA в Windows устанавливает пользователь по [общей инструкции](../README.md); настройки Windows автоматически не меняются. SMTP, native SSO, EE Secret Rotation и выдача настоящих production credentials в эту настройку не входят. Пример показывает реальное получение случайного тестового значения из vault, разграничение проектов и применение нового значения к следующему заданию Dagu.

## Конфигурация контейнера

Общий [compose.yaml](../../compose.yaml) и генерируемые начальные файлы настраиваются общей процедурой проекта. Секретные значения не записываются в эту папку.

| Параметр | Значение / назначение |
| --- | --- |
| image | `infisical/infisical:v0.167.14` |
| `HOST`, `PORT` | `0.0.0.0`, `8080` |
| `NODE_ENV` | `production` |
| `SITE_URL` | `https://infisical.lan`, без конечного `/` |
| `HTTPS_ENABLED` | `true`; это поле включает Secure cookies при завершении TLS на nginx |
| `ENCRYPTION_KEY` | Случайные 16 bytes в hex: 32 символа; сохранить для восстановления БД |
| `AUTH_SECRET` | Случайные 32 bytes в base64; сохранить независимо от vault |
| `DB_CONNECTION_URI` | PostgreSQL URI с отдельным пользователем/БД Infisical |
| `REDIS_URL` | URI отдельного Redis с паролем |
| `TELEMETRY_ENABLED` | `false` |
| `DISABLE_UPDATE_CHECK` | `true` |

Повторный запуск [init.ps1](../services/infisical/init.ps1) переводит существующий `infisical.env` на HTTPS, меняя только `SITE_URL` и `HTTPS_ENABLED`. Остальные строки, секреты и пользовательские настройки сохраняются; повторное применение не переписывает уже обновлённый файл. БД, учётные записи и ключи шифрования для этого перехода пересоздавать не нужно. После обновления окружения контейнер Infisical требуется пересоздать обычной процедурой Compose.

Сервис БД требует права пользователя на миграции: создание схем, таблиц и индексов. PostgreSQL 16 монтирует `/var/lib/postgresql/data`, но использует `PGDATA=/var/lib/postgresql/data/pgdata`: вложенный каталог позволяет `initdb` работать при наличии `.gitkeep` в корне bind mount. Redis сохраняет данные в `/data`. Каталоги на хосте — [data/infisical/](../../data/infisical/).

Health Infisical: `GET http://127.0.0.1:8080/api/status` должен вернуть JSON `message: "Ok"` и `redisConfigured: true`. PostgreSQL проверяется через `pg_isready`, Redis — аутентифицированным `redis-cli ping`. HTTP health не является проверкой SSO или права читать секрет.

## Первоначальная инициализация

[bootstrap.py](./bootstrap.py) запускается одноразовым контейнером `infisical-bootstrap`, с Python stdlib без установки пакетов. В контейнер монтируются:

- `/bootstrap` — эта папка, read-only;
- `/state` — игнорируемый Git каталог `data/bootstrap`, read-write;
- `INFISICAL_URL=http://infisical:8080`;
- `PYTHONDONTWRITEBYTECODE=1` для read-only папки кода.

Контракт входного `data/bootstrap/admin-credentials.json`:

```json
{
  "authentik": {"username": "<managed separately>", "email": "<email>", "password": "<secret>"},
  "infisical": {
    "email": "admin@infra.local",
    "password": "<generated strong password>",
    "firstName": "Infra",
    "lastName": "Admin"
  }
}
```

Скрипт создаёт администратора сервера, организацию `Infra` с этим же администратором, два проекта `infra-dagu-demo` и `infra-denied-demo`, по одному случайному `INFRA_DEMO_SECRET` в `dev`/`/` каждого проекта и identity `infra-dagu-reader`. Identity имеет штатную роль **No access в организации** и **Viewer только в infra-dagu-demo**. Поэтому Viewer читает весь выделенный demo-проект, но не соседний проект. Нестандартные роли и платные ограничения на отдельные paths не требуются.

Universal Auth выдаёт access tokens на 300 секунд с max TTL 600 секунд. Client secret первоначальной identity не имеет срока истечения и остаётся начальным credential контейнера получения секретов; его нужно хранить отдельно и отзывать/заменять через Infisical при компрометации. В Dagu этот credential и администраторский пароль не передаются.

Скрипт использует следующие API закреплённой версии:

| Действие | API и обязательные данные |
| --- | --- |
| Проверка инициализации | `GET /api/v1/admin/config` → `config.initialized` |
| Первый Server Admin + организация | `POST /api/v1/admin/signup`: `email`, `password`, `firstName`, `lastName`, `organizationName: "Infra"` |
| Вход уже существующего admin | `POST /api/v3/auth/login`: `email`, `password`; ответ `accessToken` |
| Организации admin | `GET /api/v1/organization` — **singular** |
| Выбор организации | `POST /api/v3/auth/select-organization`: `organizationId`; ответ `token` |
| Проекты | `GET/POST /api/v1/projects`; create: `projectName`, `slug`, `shouldCreateDefaultEnvs: true` |
| Identity | `GET /api/v1/identities?orgId=...`, `POST /api/v1/identities`: `name`, `organizationId`; пропущенный `role` получает штатный NoAccess |
| Проектная роль | `POST /api/v1/projects/{projectId}/memberships/identities/{identityId}`: `roles: [{"role":"viewer","isTemporary":false}]` |
| Universal Auth | `POST /api/v1/auth/universal-auth/identities/{identityId}`: `accessTokenTTL`, `accessTokenMaxTTL` |
| Client secret | `POST /api/v1/auth/universal-auth/identities/{identityId}/client-secrets`: `description`, `ttl`, `numUsesLimit` |
| Машинный вход | `POST /api/v1/auth/universal-auth/login`: `clientId`, `clientSecret`; ответ `accessToken` |
| Тестовый секрет | `GET/POST/PATCH /api/v4/secrets/INFRA_DEMO_SECRET`: `projectId`, `environment`, `secretPath`; для записи также `secretValue` |

Нет ручных SQL-вставок и выпуска собственных JWT. Admin session tokens находятся только в памяти. Публичный `/api` не исключается из Authentik: bootstrap и renderer используют внутренний адрес API.

Результаты сохраняются атомарно, без печати credentials:

- `data/bootstrap/infisical-bootstrap.json`: ID созданных объектов и результаты проверок, без admin/session токенов и secret values;
- `data/bootstrap/infisical-dagu-identity.json`: `clientId`, `clientSecret`, `clientSecretId`, `identityId`, ID проектов и параметры demo. Файл создаётся с mode `0600`; на Windows также действуют права каталога хоста.

После завершённой инициализации повторный запуск использует только машинный credential и проверяет чтение, запрет другого проекта и запрет записи. Он **не входит администратором, не сбрасывает пароль и не отключает настроенный пользователем MFA**. Для незавершённого bootstrap либо явного `--reconcile` нужен актуальный пароль из начального файла. Если человек поменял admin password в UI, этот файл не меняет пароль обратно; для новых административных операций его нужно обновить вручную.

Если существующие demo roles отличаются от ожидаемых, скрипт останавливается для проверки вместо замены прав. `--reconcile` не является механизмом обхода ограничений или сброса учётных записей. Параллельные экземпляры инициализации запускать не следует.

## Доставка и применение нового значения

[render.py](./render.py) запускается сервисом `infisical-render`. Ему достаточно read-only `infisical-dagu-identity.json` и внутреннего API; admin credentials не нужны. Скрипт:

1. Получает короткоживущий токен Universal Auth.
2. Читает разрешённый секрет; проверяет отказ чтения того же существующего имени в чужом проекте и отказ записи в свой проект.
3. Атомарно заменяет `/rendered/demo-secret` одним значением **без dotenv-обёртки и без конечного newline**.

Содержимое и credentials не печатаются. Доступ к файлу `0644` нужен UID 1000 контейнера Dagu; каталог монтируется Dagu read-only и содержит только этот демонстрационный секрет. На Docker Desktop права на файлы дополнительно определяются mount/Windows ACL. Тестовое значение не следует подменять production credentials без отдельного решения по правам хранения.

В Dagu файл читается как `/run/infra-secrets/demo-secret` штатным file secret provider. Он перечитывается перед новым заданием, поэтому после обновления файла Dagu не нужен restart. Уже запущенное задание может продолжать работу со старым значением.

Ручная проверка ротации выполняется из корня репозитория, после запуска основного стенда:

```powershell
docker compose run --rm infisical-bootstrap --rotate-demo
docker compose run --rm infisical-render
```

Первая команда меняет только случайный demo-secret через административный API, проверяя, что новая версия читается машиной. Вторая доставляет его на диск. Затем нужно снова запустить предусмотренное demo-задание Dagu и сравнить его безопасный результат с предыдущим запуском. Ни bootstrap, ни renderer не выводят значение. Без повторного renderer старый файл остаётся прежним — это граница между обновлением vault и применением потребителем.

Это ротация тестового значения, а не выпуск/отзыв credentials стороннего сервиса. Для настоящего API key/password дополнительно требуются создание нового credential в целевой системе и отзыв старого после переключения потребителей. Платный Infisical Secret Rotation для этого примера не используется.

## Восстановление и ограничения

- Сохранять PostgreSQL вместе с исходным `ENCRYPTION_KEY`, начальным `AUTH_SECRET` и credentials БД независимо от Infisical. Замена encryption key случайным значением не восстанавливает данные.
- При недоступном Authentik machine delivery через внутреннюю API-сеть продолжает использовать собственную проверку Infisical. Browser UI остаётся закрыт. Для аварийного локального входа использовать предусмотренную общую процедуру через контейнерную сеть, не открывать публичный anonymous bypass `/api`.
- При недоступном Infisical renderer завершается с ошибкой **до замены файла**. Предыдущий доставленный файл сохраняется; новые credentials без vault не выдаются. Dagu может читать прежний файл до его удаления или последующего успешного обновления.
- Если machine client secret отозван, рендеринг должен прекратиться. Для замены отозвать старый secret в Infisical, убрать только локальный файл `infisical-dagu-identity.json`, выполнить `--reconcile` с актуальным admin password и снова запустить renderer. Нельзя удалять БД, проекты или encryption keys ради повторного bootstrap.
- Если credentials-файл потерян после успешного выпуска secret и до сохранения, возможен неиспользуемый client secret. Его нужно отозвать в identity Universal Auth settings; скрипт не отзывает произвольные существующие credentials автоматически.
- Без SMTP нет email MFA, email invitations и password-reset писем. Начальный admin создаётся штатным admin API без email verification. Сохранить его пароль во внешнем recovery-наборе. Authentik добавляет внешний периметр, но не превращает локальные аккаунты в native SSO.
- Весь demo-проект доступен Viewer, включая другие его окружения; дополнительные настоящие секреты сюда не добавляются. Ограничение environment/path требует отдельной модели прав.

## Источники

- [Infisical v0.167.14](https://github.com/Infisical/infisical/releases/tag/v0.167.14), [official production Compose](https://github.com/Infisical/infisical/blob/v0.167.14/docker-compose.prod.yml).
- [Self-host environment](https://infisical.com/docs/self-hosting/configuration/envars), [env schema v0.167.14](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/lib/config/env.ts).
- [Admin signup/config API](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/admin-router.ts), [login/select organization](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v3/login-router.ts), [organization prefix](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/index.ts).
- [Projects API](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/project-router.ts), [machine identities](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/identity-router.ts), [project membership](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/identity-project-membership-router.ts).
- [Universal Auth API](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v1/identity-universal-auth-router.ts), [secret API v4](https://github.com/Infisical/infisical/blob/v0.167.14/backend/src/server/routes/v4/secret-router.ts).
