# Интеграция сервисов с Authentik и Infisical

Разбор всех 27 позиций из [Services.md](./Services.md): вход людей в панели через Authentik и централизованная выдача секретов через Infisical. Проверка документации и исходников выполнена 21 ноября 2026 года. Интеграционный стенд не запускался; ниже указаны подтверждённые возможности продуктов, предлагаемый способ подключения и проверки перед внедрением.

## Основные выводы

Authentik подходит как общий поставщик учётных записей и MFA. Полноценный единый вход получается там, где приложение поддерживает Authentik или совместимый OAuth2/OIDC в выбранной редакции. Для остальных панелей Authentik может защищать доступ через nginx, но приложение продолжит использовать собственный вход либо общую сессию без персональных ролей.

Infisical подходит как центральное хранилище секретов для всего набора. Большинству сервисов не нужен специальный коннектор: секреты доставляются в контейнер через Infisical CLI, Agent или API. Доставка, применение нового значения приложением и отзыв старого credential — отдельные действия.

Полностью бесплатный вариант с полноценным SSO во всех панелях не подтверждается. Существенные ограничения: лицензия SSO у Dagu 2.27.0, Pro/Enterprise у Semaphore UI, Enterprise у Unleash и лицензия self-hosted SSO у Infisical. Windmill Community ограничивает встроенный SSO десятью пользователями, LiteLLM — пятью. У локальных инструментов без пользователей прокси не добавляет внутренний RBAC и персональный аудит.

Рекомендуемый подход: нативный вход для поддерживающих его сервисов; отдельный Authentik Proxy Provider для остальных UI; собственная машинная аутентификация для API и заданий; независимые начальные ключи для запуска и восстановления Authentik и Infisical.

## Исходное состояние проекта до интеграции

В [compose.yaml](../compose.yaml) закреплены Dagu 2.27.0, Windmill 1.881.1 и LiteLLM v1.109.0. У остальных приложений из каталога версия пока не выбрана. Возможности их текущей документации нельзя автоматически переносить на произвольный старый образ; перед настройкой нужно закрепить tag или commit.

На момент исходного обзора nginx обслуживал HTTP на `127.0.0.1:80`, Dagu использовал `auth.mode=builtin`, Windmill и LiteLLM получали секреты из локальных файлов окружения. Authentik и Infisical ещё не были подключены. После обзора в [Compose](../compose.yaml) добавлены Authentik и Infisical, forward auth для Dagu и HTTPS на nginx с локальным CA. Infisical доступен напрямую через nginx со штатной авторизацией приложения; проверка Authentik перед ним отключена по решению пользователя. Текущий запуск описан в [инструкции инфраструктуры](../infra/README.md), выпуск и обновление сертификатов — в [инструкции PKI](../infra/services/step-ca/README.md).

По последующему решению пользователя самописные API-bootstrap и renderer Infisical, демонстрационные проекты и машинный доступ удалены, данные Infisical сброшены. Его аккаунт, проекты и интеграции настраиваются пользователем вручную по [инструкции](../infra/services/infisical/README.md). Предлагаемые ниже интеграции описывают возможное дальнейшее устройство, а не автоматически включённую настройку.

Все новые сервисы, CLI получения секретов и Agent запускаются в Docker. Конфигурации размещаются в [infra/](../infra/), постоянные данные — в [data/](../data/). Системные `hosts`, DNS, firewall и хранилище сертификатов Windows агент не меняет; локальные имена пользователь задаёт вручную согласно [правилам проекта](../AGENTS.md).

## Общая схема интеграции

```mermaid
flowchart LR
    Browser[Браузер] --> Nginx[nginx]
    Nginx --> Native[UI с нативным OIDC]
    Native <-->|Вход пользователя| Authentik[Authentik]
    Nginx -->|auth_request| Outpost[Authentik outpost]
    Outpost --> Authentik
    Nginx --> Protected[UI под защитой прокси]
    Infisical[Infisical API] -->|Machine Identity| Delivery[CLI или Agent в Docker]
    Delivery -->|env или файл| Apps[Конфигурация приложений]
    Delivery -->|Секреты конкретного задания| Jobs[Workers и runners]
    Authentik -->|OIDC при наличии лицензии| Infisical
```

Стрелки показывают связи компонентов; запрос секрета инициирует CLI, Agent или задание. Машинное получение секретов не должно зависеть от браузерной сессии Authentik.

### Вход и права

Используем три разных механизма:

| Механизм | Что получает пользователь | Что остаётся в приложении |
| --- | --- | --- |
| Нативный OAuth2/OIDC | Вход через Authentik и собственная учётная запись приложения | Сессия, роли, membership; синхронизация групп включается отдельно |
| Доверенные заголовки | Вход по личности, проверенной прокси, если приложение поддерживает такой режим | Правила доверия к прокси, создание пользователя, назначение ролей |
| Forward auth без поддержки личности приложением | Допуск к UI по политике Authentik | Второй экран входа либо общая панель без персональных прав |

В Authentik удобно завести группы доступа, например `infra-admins`, `infra-operators`, `infra-viewers`, и отдельные application policies. Эти имена — предлагаемая модель проекта. Они не становятся ролями всех приложений автоматически. По умолчанию новому пользователю не выдаётся администратор; роли и доступ к проектам задаются явно.

Для нативного OIDC создаётся отдельный confidential client на приложение, используется Authorization Code и PKCE, где поддерживается. Начальные scopes: `openid profile email`; `groups` добавляется для конкретного mapping, `offline_access` — только при необходимости refresh token. Для совместимости проверяющих JWT приложений выбирается асимметричный signing key, например RS256.

Пример адресов будущего HTTPS-стенда:

```text
issuer:    https://authentik.lan/application/o/<application-slug>/
discovery: https://authentik.lan/application/o/<application-slug>/.well-known/openid-configuration
token:     https://authentik.lan/application/o/token/
userinfo:  https://authentik.lan/application/o/userinfo/
```

Redirect URI берётся из документации конкретного приложения и регистрируется точно, без общего wildcard. Блокировка пользователя в Authentik не гарантирует немедленного отзыва уже выданной сессии приложения, SSH-ключа или API-токена. Для них отдельно проверяются срок действия и процедура отзыва.

Источники: [Authentik OAuth2/OIDC](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/), [официальный исходник документации](https://github.com/goauthentik/authentik/blob/main/website/docs/add-secure-apps/providers/oauth2/index.mdx).

### Локальные адреса и HTTPS

HTTPS реализован для подключённых приложений через nginx и локальный step-ca; доверие корневому сертификату в Windows устанавливает пользователь, внутри контейнеров оно настраивается автоматически. Это не подтверждает работоспособность всех будущих OIDC-клиентов: Phoenix, например, требует HTTPS для удалённого OIDC configuration URL. Адреса ещё не подключённых приложений ниже остаются целевой конфигурацией.

Браузер и контейнеры должны видеть один и тот же публичный issuer Authentik. Записи Windows `hosts` не передаются контейнерам автоматически. Внутри Compose публичные имена можно направить Docker network aliases на nginx, по образцу уже существующих алиасов. Discovery, token, userinfo и JWKS должны быть доступны из backend-контейнеров, а цепочка TLS — доверенной в браузере и контейнерах. Подмена issuer внутренним именем `http://authentik:9000` вместо публичного адреса ломает проверку токенов.

`dagu.lan`, `grafana.lan` и другие имена не являются поддоменами `infra.lan`. Поэтому для прокси выбирается **Forward auth single application** с отдельной политикой каждого сервиса. Общий cookie `.infra.lan` для этих адресов не подходит. Повторный вход проходит через центральную сессию Authentik, без повторного ввода пароля при действующей сессии.

### Прокси и машинные интерфейсы

nginx использует официальный шаблон Authentik: `auth_request /outpost.goauthentik.io/auth/nginx`, обработку `401`, передачу `Set-Cookie` и маршрут `/outpost.goauthentik.io/`, доступный для самого процесса входа. Authentik не защищается собственным forward auth. Для outpost достаточно embedded или вручную управляемого контейнера; доступ к Docker socket ради SSO не требуется.

Заголовки личности из запроса клиента очищаются или перезаписываются значениями, полученными от outpost. Доступ к backend в обход доверенного nginx закрывается. Заголовки `X-authentik-*` учитываются приложением только при явно поддерживаемом и настроенном trusted-header режиме.

API, webhooks, Git, npm, OCI, ingest телеметрии и backup-клиенты сохраняют собственную аутентификацию. Для них нельзя возвращать HTML-редирект на вход. Правила определяются по реальным маршрутам и протоколам сервиса; общее исключение всего `/api` недопустимо, поскольку там же могут находиться административные операции UI. Если UI и автоматизация не разделяются безопасно по маршрутам, потребуется отдельная точка доступа с собственной проверкой credentials.

Отдельно проверяются `Authorization`, WebSocket, SSE и длительные соединения. В Authentik Proxy Provider настройка **Intercept header authentication** может перехватывать Bearer-токен самого приложения; её поведение нужно согласовать с выбранными маршрутами.

Источники: [Forward auth](https://docs.goauthentik.io/add-secure-apps/providers/proxy/forward_auth/), [nginx template](https://docs.goauthentik.io/add-secure-apps/providers/proxy/server_nginx/), [header authentication](https://docs.goauthentik.io/add-secure-apps/providers/proxy/header_authentication/).

## Централизованная выдача секретов

### Способы доставки

| Способ | Применение | Как применяются изменения |
| --- | --- | --- |
| CLI в entrypoint контейнера | Получить секреты и запустить процесс с нужными env | Повторное получение при restart или recreate |
| Infisical Agent и общий volume | Отрендерить конфигурацию или отдельные secret files | Только если приложение перечитывает файл либо получает reload/restart |
| SDK или API внутри задания | Выдать credentials конкретному worker/job на время работы | Новое задание читает актуальную версию; старый credential отзывается отдельно |
| Синхронизация через API приложения | Заполнить внутренний Key Store, variables или настройки | Нужен отдельный адаптер и проверка обновления/удаления копий |

Предпочтителен документированный файл или `*_FILE`, если приложение действительно поддерживает соответствующий параметр. Docker Compose не превращает произвольную переменную `PASSWORD` в `PASSWORD_FILE`. При передаче через env секрет остаётся доступен процессу и администраторам контейнерной среды; Infisical меняет источник и порядок выдачи, но не устраняет эту особенность env.

`env_file` из Compose читается до создания контейнера. Поэтому Agent, который создаёт файл после запуска приложения, не может обновить его окружение. Для этого варианта нужен отдельный предварительный контейнер получения секретов и последующий recreate; проще использовать entrypoint или файл, который читает само приложение. Agent выполняет hook внутри своего контейнера и сам по себе не перезапускает соседний контейнер. Поддержку persistent offline cache в обычном Compose не предполагаем.

### Учётные записи и границы доступа

Для каждого сервиса или отдельного класса заданий создаётся своя Machine Identity. В базовом Compose-варианте Universal Auth обменивает client ID и client secret на ограниченный по времени токен Infisical. Личный токен администратора и браузерный токен Authentik не используются как общие credentials всех контейнеров.

Базовые роли Infisical доступны в free self-hosted, custom roles требуют Enterprise. Проектная роль Viewer читает весь проект, включая все его окружения. Поэтому для бесплатного начального варианта безопасная простая граница — отдельный проект на сервис и отдельный проект для другой границы доверия, например production или заданий из недоверенных PR. Доступ только к environment/path через Additional Privileges нужно отдельно подтвердить на выбранной версии и лицензии; наличие папки само по себе не ограничивает Viewer.

На сервер UI передаются его DB/OIDC/session credentials. Ключи провайдеров, SSH, Git, Ansible и облаков получает конкретный исполнитель, которому они нужны. Общий worker с правами на все проекты Infisical превращается в общую точку доступа ко всем секретам.

TTL задаётся явно. Обновление значения в Infisical не меняет пароль в PostgreSQL, токен в registry или секрет клиента в Authentik. Настоящая ротация включает создание нового credential в целевой системе, доставку потребителям, проверку работы и отзыв старого. Encryption keys существующих БД и хранилищ не ротируются как обычные пароли.

Источники: [Universal Auth](https://infisical.com/docs/documentation/platform/identities/universal-auth), [Infisical Agent](https://infisical.com/docs/integrations/platforms/infisical-agent), [Docker integration](https://infisical.com/docs/integrations/platforms/docker), [RBAC](https://infisical.com/docs/documentation/platform/access-controls/role-based-access-controls), [Additional Privileges](https://infisical.com/docs/documentation/platform/access-controls/additional-privileges).

### Начальные ключи и восстановление

Infisical запускается без обращения к собственному API: credentials его PostgreSQL/Redis, `ENCRYPTION_KEY` и `AUTH_SECRET` нужны до запуска хранилища. Первоначальные `AUTHENTIK_SECRET_KEY`, credentials БД Authentik и начальные machine credentials также должны быть доступны независимо от выдачи секретов через Infisical. Копию можно учесть в Infisical позднее, но единственная recovery-копия не должна храниться внутри восстанавливаемого сервиса.

Начальные файлы размещаются вне Git, с ограниченным доступом; сохраняемые данные стенда — в [data/](../data/). Нужна отдельная защищённая резервная копия encryption keys вместе с согласованной копией соответствующих БД. При переносе существующих Windmill, LiteLLM и других приложений сохраняются текущие ключи шифрования; новые случайные значения нельзя просто подставить вместо них.

Порядок запуска: nginx и зависимости Infisical → Infisical API → Authentik и outpost → потребители секретов → включение SSO для UI Infisical. Это исключает цикл «для старта Infisical нужен секрет из Infisical» и зависимость machine auth от браузерного SSO. Для обоих управляющих сервисов до включения обязательного SSO проверяется аварийный доступ.

Источники: [Infisical environment variables](https://infisical.com/docs/self-hosting/configuration/envars), [Authentik Docker Compose](https://docs.goauthentik.io/install-config/install/docker-compose/), [Authentik recovery](https://docs.goauthentik.io/troubleshooting/login/).

## Матрица единого входа

«Прокси» означает допуск к UI через Authentik; наличие полноценной учётной записи приложения указано отдельно. Для каждой строки доставка секретов раскрыта в следующем разделе.

| Сервис | Предпочтительный вход | Существенное условие |
| --- | --- | --- |
| nginx | Forward auth для защищаемых маршрутов | Собственных пользователей приложения нет |
| Dagu | Нативный OIDC | В 2.27.0 и OIDC, и trusted proxy login требуют SSO license |
| Windmill | Встроенный Authentik provider | Community vendor image: до 10 SSO пользователей; group sync — Enterprise |
| Kandev | Прокси | Нативный SSO ещё не реализован; local auth experimental |
| Forgejo | Нативный OIDC | Отдельно настраиваются group → org/team mappings |
| Semaphore UI | Нативный OIDC | Pro/Enterprise; group mapping — Enterprise |
| Unleash | Нативный OIDC в Enterprise | OSS: прокси с local login либо собственный auth hook |
| StrictDoc | Прокси | Персональные пользователи и RBAC не подтверждены |
| SpecForge | Прокси | Нужна контейнерная упаковка локального daemon |
| SpecWeave | Сначала PoC размещения, затем прокси | Loopback и Host/Origin checks мешают обычному reverse proxy |
| LiteLLM Proxy | Generic OIDC | Бесплатный SSO до 5 пользователей; далее Enterprise |
| Langfuse | Нативный OAuth/OIDC | Проверять настройки выбранного major; расширенные права — EE |
| Arize Phoenix | Нативный OIDC | Включить auth; удалённый discovery URL требует HTTPS |
| Promptfoo | Прокси для OSS | Нативный SSO/RBAC относится к Enterprise |
| Grafana | Generic OAuth/OIDC | Доступен в OSS; team sync — отдельная Enterprise функция |
| Prometheus | Прокси | Пользователей OIDC и RBAC внутри нет |
| Grafana Alloy | Прокси | Служебный UI без персональной модели доступа |
| Uptime Kuma | Прокси и собственный вход | Для стабильной ветки 2.x нативный OIDC не подтверждён |
| Homepage | Нативный OIDC в v2 | Для v1 — прокси; личные роли и фильтрация виджетов не следуют из OIDC |
| ntfy | Прокси для UI и собственный вход | Native users/tokens/topic ACL; OIDC не подтверждён |
| Portainer CE | Custom OAuth через Authentik | Автоматический team mapping и расширенные права не считать возможностями CE |
| Authentik | Собственный login flow и MFA | Не защищать собственным forward auth |
| Infisical | General OIDC через Authentik | Self-hosted license и проверка email-домена |
| Kopia | Прокси и собственная аутентификация | HTTP Basic и repository users сохраняются |
| Verdaccio | Прокси для UI | Полное OIDC требует выбора и проверки auth plugin |
| zot | Нативный generic OIDC | UI login и OCI client credentials — разные механизмы |
| OWASP ZAP | Прокси перед WebSwing | Общая desktop-сессия, без персонального RBAC ZAP |

## Интеграция каждого сервиса

### nginx

- **Authentik:** общая точка маршрутизации и `auth_request` для панелей без нативного SSO. Для приложений с OIDC проксирует их штатный вход. Сам nginx не получает отдельную пользовательскую учётную запись.
- **Infisical:** в целевой HTTPS-конфигурации можно доставлять закрытые TLS-ключи и credentials upstream; публичные сертификаты и маршруты секретами не являются. Обновлённые файлы применяются после проверки конфигурации и reload. Доступ к TLS-ключам самого входного слоя нужен и при недоступном Infisical.
- **Проверка:** разрешённый/запрещённый пользователь, поддельные identity headers, отсутствие обхода к backend, login/logout redirects, cookies, WebSocket/SSE и машинный API без HTML-редиректа.
- **Источники:** [nginx auth_request](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html), [шаблон Authentik](https://docs.goauthentik.io/add-secure-apps/providers/proxy/server_nginx/).

### Dagu

- **Authentik:** у закреплённой 2.27.0 нативный OIDC и trusted proxy login проверяют активную SSO license. Предпочтителен OIDC с явным mapping групп на роли и доступ к workflows. Без лицензии forward auth перед builtin оставляет два входа; отключение builtin даёт общую панель и теряет внутреннее разделение пользователей.
- **Infisical:** настройки сервера через env/file, секреты заданий — через поддерживаемый file/env provider или CLI/API внутри конкретного задания. Нативный Infisical provider в проверенном tag не найден. Не передавать все job credentials в общий scheduler.
- **Проверка:** license gate, первый OIDC-вход, viewer/operator/admin и неизвестная группа, изменение membership при повторном входе, аварийный local admin, API key без browser redirect; тестовый job получает только свой секрет после ротации и не печатает его.
- **Источники:** [OIDC в 2.27.0](https://github.com/dagu-org/dagu/blob/v2.27.0/internal/service/frontend/auth/oidc.go), [trusted proxy](https://github.com/dagu-org/dagu/blob/v2.27.0/internal/service/frontend/auth/trustedproxy.go), [secret providers](https://github.com/dagu-org/dagu/tree/v2.27.0/internal/secret/providers).

### Windmill

- **Authentik:** использовать встроенный provider Authentik; callback `/user/login_callback/authentik`. У Community vendor image предел 10 SSO пользователей. Generic Custom OAuth и синхронизация IdP groups относятся к Enterprise; роли workspace/folder настраиваются отдельно. Самостоятельная AGPL-сборка и готовый Community binary могут различаться по возможностям.
- **Infisical:** `DATABASE_URL` и настройки старта — через контейнерную доставку. Секреты исполнения worker получает в конкретном job через CLI/SDK/API; альтернатива — отдельная синхронизация в Windmill secret variables с копией в его хранилище. Перечисленные Windmill external secret backends не означают поддержку Infisical.
- **Проверка:** provider именно в образе 1.881.1, два SSO-пользователя с разными folder permissions, editor/debugger WebSocket, API tokens; job получает новый секрет после ротации. Маскирование stdout/stderr для секретов, прочитанных напрямую из Infisical, проверяется отдельно.
- **Источники:** [Authentik setup](https://www.windmill.dev/docs/advanced/setup_oauth#authentik), [provider в 1.881.1](https://github.com/windmill-labs/windmill/blob/v1.881.1/frontend/src/lib/components/AuthentikSetting.svelte), [редакции](https://www.windmill.dev/pricing), [variables and secrets](https://github.com/windmill-labs/windmilldocs-public/blob/main/docs/core_concepts/2_variables_and_secrets/index.mdx).

### Kandev

- **Authentik:** текущая документация описывает только локальные аккаунты и будущую готовность модели к OIDC. Для прототипа — Authentik перед всей origin. Experimental local auth выключен по умолчанию; при его включении остаётся второй вход. Без него прокси предоставляет доступ к общей панели и не создаёт отдельных Kandev-пользователей.
- **Infisical:** ключи LLM/агентов, Git и интеграций выдаются процессу исполнения через env/file либо адаптер к secret store Kandev. User-global и workspace secrets нельзя заменить одной общей переменной процесса без потери границ. CLI logins и файлы credentials агентов требуют отдельной изоляции исполнителей.
- **Проверка:** сохранить исходный Host для Origin checks, проверить `/ws`, MCP и previews; для машинного доступа использовать PAT. Если PAT передаётся в query WebSocket, исключить его из логов. Проверить, какой executor действительно получает выбранный секрет и что происходит с PAT после отключения пользователя.
- **Источники:** [authentication](https://kandev.ai/docs/authentication), [Docker](https://kandev.ai/docs/docker), [официальный репозиторий](https://github.com/kdlbs/kandev).

### Forgejo

- **Authentik:** нативный OpenID Connect, callback `/user/oauth2/authentik/callback`; автосоздание пользователя и group → organization/team mapping настраиваются явно. Browser SSO не заменяет SSH keys, HTTPS Git/PAT и credentials Actions runners.
- **Infisical:** DB/SMTP/OIDC credentials и `SECRET_KEY` — через файлы/env конфигурации. Ключ шифрования существующей установки сохраняется. Actions job получает отдельную Machine Identity и нужные secrets; готовую GitHub Action нельзя без проверки считать интеграцией с Forgejo. Runner registration token и постоянный credential runner — разные секреты.
- **Проверка:** первый вход, права mapped team на repository, удаление membership при повторном входе, HTTPS/SSH clone и push, runner job без cookies Authentik; недоверенный PR не получает credentials доверенного проекта.
- **Источники:** [Authentik integration](https://integrations.goauthentik.io/development/forgejo/), [OIDC group mappings](https://forgejo.org/docs/latest/admin/advanced/oidc-group-mappings/), [configuration](https://forgejo.org/docs/latest/admin/config-cheat-sheet/).

### Semaphore UI

- **Authentik:** текущая таблица редакций относит OIDC и LDAP/AD к Pro/Enterprise, group mapping — к Enterprise. Нативный пример Authentik использует callback `/api/auth/oidc/authentik/redirect/`. В Community прокси перед local auth оставляет два входа.
- **Infisical:** OIDC поддерживает `client_id_file` и `client_secret_file`, подходящие для Agent. SSH/become/Ansible Vault/Terraform credentials получает место исполнения задания. Возможны Infisical CLI/SDK, Ansible lookup или отдельная синхронизация в Key Store. Поддержку Vault/OpenBao нельзя считать поддержкой Infisical.
- **Проверка:** доступность OIDC по лицензии до настройки, project permissions, group mapping при Enterprise, remote runner/API без редиректов, выполнение Ansible/Terraform с тестовым секретом без его вывода в лог.
- **Источники:** [редакции](https://semaphoreui.com/pricing), [OIDC](https://github.com/semaphoreui/semaphore-docs/blob/main/docs/admin-guide/authentication/openid.md), [Authentik](https://github.com/semaphoreui/semaphore-docs/blob/main/docs/admin-guide/authentication/openid/authentik.md), [secret sync](https://github.com/semaphoreui/semaphore-docs/blob/main/docs/user-guide/key-store/secret-sync.md).

### Unleash

- **Authentik:** нативный OIDC/SAML относится к Enterprise. В OSS возможны прокси с local login либо собственный custom authentication hook. Одно `AUTH_TYPE=custom` не реализует вход по заголовкам: штатная fallback-реализация запрещает доступ, требуется код интеграции и назначения прав.
- **Infisical:** DB/session/OIDC credentials на старте; SDK, frontend, client и admin API tokens выдаются конкретным потребителям. Единый вход оператора не заменяет ключи SDK и не отзывает их автоматически.
- **Проверка:** выбрать Enterprise либо конкретный OSS-сценарий; проверить viewer/admin, SDK polling/streaming без browser session, отзыв старого API token и применение новой конфигурации после ротации.
- **Источники:** [SSO](https://docs.getunleash.io/concepts/sso), [configuration](https://docs.getunleash.io/deploy/configuring-unleash), [default custom auth](https://github.com/Unleash/unleash/blob/main/src/lib/default-custom-auth-deny-all.ts).

### StrictDoc

- **Authentik:** защищать весь сервер через forward auth. В проверенных guide и server code нативные SSO, пользователи и RBAC не подтверждены; заголовок username не создаёт аудит редакторов. Для чтения можно отдельно публиковать статический HTML под защитой nginx.
- **Infisical:** самому UI документации секреты обычно не нужны. Git/export/publish credentials передаются отдельному заданию, которому разрешена публикация; общий vault редактору не требуется.
- **Проверка:** закрыты HTML, mutation routes и WebSocket; после допуска работают редактирование и reload. Для режима чтения запись недоступна. Предупреждение StrictDoc о недостаточной защищённости web server для публичного размещения сохраняет силу и за gateway.
- **Источники:** [web server guide](https://strictdoc.readthedocs.io/en/stable/stable/docs/strictdoc_01_user_guide.html#SECTION-UG-Web-server), [server code](https://github.com/strictdoc-project/strictdoc/blob/main/strictdoc/server/app.py).

### SpecForge

- **Authentik:** речь о Monotoba/specforge. Нативная модель SSO/users/RBAC в просмотренных материалах не найдена. Gateway защищает общую project/session. Daemon по умолчанию слушает `127.0.0.1:8765`; отдельному nginx-контейнеру нужен явно предусмотренный способ доступа, а не обычная попытка обратиться к loopback другого контейнера.
- **Infisical:** `ANTHROPIC_API_KEY` и `OPENAI_API_KEY` — в окружение daemon/job. Optional HMAC webhook secret — в генерируемую runtime-конфигурацию. Literal keys не сохраняются в репозитории и project config. MCP рассматривается отдельно от browser UI.
- **Проверка:** контейнерная упаковка, доступ nginx к daemon, защита `/ui` и REST mutation routes, тестовый LLM-вызов; ключ не виден в UI/config/log. Определить транспорт и проверку доступа MCP.
- **Источники:** [репозиторий](https://github.com/Monotoba/specforge), [daemon](https://github.com/Monotoba/specforge/blob/main/specforge_daemon/main.py), [LLM credentials](https://github.com/Monotoba/specforge/blob/main/specforge_core/llm.py).

### SpecWeave

- **Authentik:** для anton-abyzov/specweave сначала нужен PoC самого размещения. Dashboard слушает loopback; Host checks разрешают localhost/loopback, а запись проверяет совпадающий HTTP Origin. Обычный reverse proxy с `specweave.lan` не доказан работоспособным. Простого переписывания Host недостаточно; отключать CSRF/Origin checks ради прокси нельзя. Нужен поддерживаемый upstream способ либо отдельная адаптация.
- **Infisical:** credentials CLI и интеграций выдаются конкретному контейнеру/job через env/file. Возможности dashboard ограничиваются правами общего серверного процесса; прокси не создаёт per-user RBAC внутри него.
- **Проверка:** сначала чтение и изменение данных через внешний hostname с сохранением защиты Origin/CSRF, затем Authentik, SSE и истечение сессии. До успешного PoC статус — условная совместимость, нативный SSO не подтверждён.
- **Источники:** [репозиторий](https://github.com/anton-abyzov/specweave), [local request checks](https://github.com/anton-abyzov/specweave/blob/develop/src/dashboard/server/local-request.ts), [dashboard server](https://github.com/anton-abyzov/specweave/blob/develop/src/dashboard/server/dashboard-server.ts).

### LiteLLM Proxy

- **Authentik:** Generic OIDC подтверждён в v1.109.0. Настройки: `GENERIC_CLIENT_ID`, `GENERIC_CLIENT_SECRET`, `GENERIC_AUTHORIZATION_ENDPOINT`, `GENERIC_TOKEN_ENDPOINT`, `GENERIC_USERINFO_ENDPOINT`, внешний `PROXY_BASE_URL`; callback `/sso/callback`. Для постоянной личности предпочтителен `sub` через `GENERIC_USER_ID_ATTRIBUTE`. SSO бесплатен до 5 пользователей; далее Enterprise. Mapping `GENERIC_USER_ROLE_ATTRIBUTE` настраивается явно, без выдачи `proxy_admin` всем вошедшим.
- **Infisical:** provider API keys, OIDC secret, `DATABASE_URL`, `LITELLM_MASTER_KEY` и аварийный UI password — через env контейнера. Существующий `LITELLM_SALT_KEY` сохраняется вместе с БД: он нужен для расшифрования credentials. Прямой Infisical adapter среди LiteLLM Secret Manager backends не подтверждён.
- **Готовая интеграция:** у Infisical есть LiteLLM App Connection для dual-phase rotation виртуальных API keys. Это управление ключами через API LiteLLM, а не поставка provider secrets в LiteLLM. Нужен management-capable key; предпочтителен отдельный `proxy_admin` со scoped key для операций управления ключами. Требуется план или лицензия Infisical с Secret Rotation; перед использованием подтвердить доступность в выбранной self-hosted редакции.
- **Проверка:** SSO и роли двух пользователей, отказ чужой группе, запрос модели с virtual key без browser session; создание нового ключа, переключение потребителя и отзыв старого. Provider credentials применяются после обновления окружения/recreate. Master key не используется как общий ключ агентов.
- **Источники:** [SSO](https://docs.litellm.ai/docs/proxy/admin_ui_sso), [код v1.109.0](https://github.com/BerriAI/litellm/blob/v1.109.0/litellm/proxy/management_endpoints/ui_sso.py), [secret managers](https://docs.litellm.ai/docs/secret), [Infisical connection](https://infisical.com/docs/integrations/app-connections/litellm), [API key rotation](https://infisical.com/docs/documentation/platform/secret-rotation/litellm-api-key), [проверка разрешения Secret Rotation](https://github.com/Infisical/infisical/blob/main/backend/src/ee/services/secret-rotation-v2/secret-rotation-v2-service.ts).

### Langfuse

- **Authentik:** нативный provider в self-hosted OSS; текущая документация v4 использует `AUTH_AUTHENTIK_CLIENT_ID`, `AUTH_AUTHENTIK_CLIENT_SECRET`, `AUTH_AUTHENTIK_ISSUER`, внешний `NEXTAUTH_URL` и callback `/api/auth/callback/authentik`. Возможность и переменные сверяются с выбранным major. OAuth-вход не означает автоматического mapping IdP groups на все права Langfuse; project-level role overrides, SCIM и Organization Management API относятся к Enterprise.
- **Infisical:** OIDC secret, `NEXTAUTH_SECRET`, `SALT`, `ENCRYPTION_KEY`, credentials PostgreSQL/ClickHouse/Redis/S3/SMTP доставляются согласованно web и worker. Project public/secret API key pair для SDK передаётся отдельно соответствующим клиентам. `SALT` и `ENCRYPTION_KEY` связаны с сохранёнными данными; для их изменения нужен отдельный процесс миграции.
- **Проверка:** вход нового и существующего пользователя в нужную организацию, Viewer/Member permissions, SDK ingestion без Authentik cookies; после ротации обычного DB/OIDC credential и redeploy web/worker остаются работоспособными. Локальный вход отключается только после проверки пути восстановления.
- **Источники:** [authentication and SSO](https://langfuse.com/self-hosting/security/authentication-and-sso), [редакции](https://langfuse.com/self-hosting/license-key), [RBAC](https://langfuse.com/docs/administration/rbac), [configuration](https://langfuse.com/self-hosting/configuration).

### Arize Phoenix

- **Authentik:** generic OIDC есть в OSS Phoenix. Включается auth и задаются `PHOENIX_OAUTH2_<IDP>_CLIENT_ID`, `_CLIENT_SECRET`, `_OIDC_CONFIG_URL`; callback по шаблону `/oauth2/<idp>/tokens` сверяется с выбранным IDP slug. Discovery URL требует HTTPS, кроме localhost. Текущие docs поддерживают allowed groups и role mapping ADMIN/MEMBER/VIEWER, но эти параметры нужно проверить на закреплённом релизе.
- **Infisical:** OIDC secret, DB credentials, signing/auth secrets выбранной версии — в env. SDK/OTEL получает отдельный system API key через `PHOENIX_API_KEY`. Собственное хранилище LLM secrets Phoenix не является готовым Infisical connector; его заполнение требует отдельной синхронизации. Initial admin password нельзя считать механизмом смены существующего пароля.
- **Проверка:** чужая группа отклоняется, Viewer не выполняет запрещённую запись, смена роли применяется после нового входа; проверить настройку resync ролей. OTEL/SDK ingestion работает с Bearer key без browser redirect. Ротация signing secret проверяется отдельно от обычных provider credentials.
- **Источник:** [официальная документация authentication](https://github.com/Arize-ai/phoenix/blob/main/docs/phoenix/self-hosting/features/authentication.mdx).

### Promptfoo

- **Authentik:** у OSS self-host нет встроенных authentication, SSO и RBAC. Защищать UI и относящиеся к нему API через прокси, предоставляя доступ к общему экземпляру. Enterprise on-prem SSO работает через поставляемый FusionAuth; это другая конфигурация и редакция.
- **Infisical:** ключи провайдеров и тестируемых систем поступают в конкретную eval-среду через env/file. Сервер просмотра результатов не должен получать все credentials тестов. Значения в eval YAML, SQLite и share output не исчезнут от переноса исходного секрета в Infisical.
- **Проверка:** anonymous UI/API закрыты; разрешённый пользователь видит результаты. CLI/CI публикует eval через закрытую Docker-сеть или отдельный аутентифицированный машинный маршрут. У OSS backend нет собственной проверки, которую можно подразумевать при исключении API из forward auth. Тестовый секрет отсутствует в результатах и share output.
- **Источники:** [OSS self-host limitations](https://github.com/promptfoo/promptfoo/blob/main/site/docs/usage/self-hosting.md), [Enterprise SSO](https://github.com/promptfoo/promptfoo/blob/main/site/docs/enterprise/sso.md).

### Grafana

- **Authentik:** в Grafana OSS доступен Generic OAuth/OIDC, callback `/login/generic_oauth`. `role_attribute_path` назначает Viewer/Editor/Admin, `role_attribute_strict=true` запрещает вход без подходящей роли. Право Grafana server admin включается отдельно и по умолчанию не требуется. Team Sync не входит в OSS.
- **Infisical:** `GF_*` env или config provider `$__file{...}` позволяют доставить OIDC/DB/datasource credentials. Enterprise Vault provider не является Infisical connector. API-доступ использует отдельные service account tokens. Существующий `secret_key` сохраняется: с ним связаны зашифрованные datasource settings.
- **Проверка:** Viewer/Editor для двух групп, отказ неизвестной группе, service account без browser flow; datasource-запросы к Prometheus проходят по машинному маршруту. Env/config credentials применяются после нужного restart или обновления provisioning/API. `admin_password` при старте не меняет пароль уже существующего admin.
- **Источники:** [Generic OAuth](https://grafana.com/docs/grafana/latest/setup-grafana/configure-access/configure-authentication/generic-oauth/), [configuration and file provider](https://grafana.com/docs/grafana/latest/setup-grafana/configure-grafana/).

### Prometheus

- **Authentik:** forward auth перед browser UI. Нативный web server поддерживает Basic auth/TLS, но не полноценный OIDC login или пользовательский RBAC. Параметр `oauth2` для scrape target описывает исходящий доступ к target, а не вход человека в Prometheus.
- **Infisical:** Agent формирует web-config, bcrypt hashes и TLS-файлы; scrape credentials выдаются через документированные `password_file`, `credentials_file` и другие поддерживаемые поля. Grafana использует отдельный внутренний машинный путь с выбранной аутентификацией.
- **Проверка:** browser UI закрыт, разрешённая группа выполняет query; Grafana получает JSON, а не HTML/302. Web-config перечитывается при HTTP-запросах; основной scrape config требует документированного reload. Применение отдельно вынесенного credential file проверяется по типу поля.
- **Источник:** [официальная документация TLS и web authentication](https://github.com/prometheus/prometheus/blob/main/docs/configuration/https.md).

### Grafana Alloy

- **Authentik:** forward auth перед диагностическим HTTP UI; разрешить операторам. Нативная персональная модель UI не подтверждена. OAuth2-компоненты telemetry pipeline не являются SSO панели. Reload/debug endpoints также входят в защищаемую поверхность.
- **Infisical:** Agent пишет token-файлы, Alloy читает их через `local.file` с `is_secret=true`. Этот компонент наблюдает изменения и обновляет зависимые компоненты; для Docker bind mounts на Windows нужно проверить fsnotify/poll и замену файла. `sys.env` подходит для старта, но не обновляет env работающего процесса.
- **Проверка:** UI и управляющие endpoints закрыты; metrics/OTLP/remote write не получают browser redirect. Изменение тестового token-файла приводит к использованию нового credential конкретным exporter без вывода значения в debug UI/log.
- **Источники:** [HTTP endpoints](https://grafana.com/docs/alloy/latest/reference/http/), [local.file](https://grafana.com/docs/alloy/latest/reference/components/local/local.file/), [sys.env](https://grafana.com/docs/alloy/latest/reference/stdlib/sys/).

### Uptime Kuma

- **Authentik:** для стабильной ветки 2.x подтверждённого нативного OIDC нет; ориентир проверки — релиз 2.5.12. Прокси с сохранённой Kuma auth оставляет второй вход. Отключение Kuma auth означает доверие только внешнему периметру и общую административную область; персональные роли из Authentik при этом не появляются. Изменения будущей v3 в master нельзя переносить на stable 2.x.
- **Infisical:** monitor credentials, notification tokens, push URL/tokens и DB credentials можно хранить централизованно. Большая часть настроек мониторов и уведомлений сохраняется через UI в БД Kuma; универсальная env-инъекция их не обновляет. Нужны поддерживаемая автоматизация выбранной версии либо отдельное ручное применение.
- **Проверка:** Socket.IO/WebSocket работают после входа; прямой backend недоступен. Push monitors и metrics используют собственные credentials без browser cookies. После замены notification credential обновлена настройка в Kuma и реально отправлено тестовое уведомление.
- **Источники:** [stable 2.5.12](https://github.com/louislam/uptime-kuma/releases/tag/2.5.12), [auth source](https://github.com/louislam/uptime-kuma/blob/2.5.12/server/auth.js), [security settings](https://github.com/louislam/uptime-kuma/blob/2.5.12/src/components/settings/Security.vue).

### Homepage

- **Authentik:** начиная с v2 есть нативный OIDC gate: `HOMEPAGE_AUTH_ENABLED=true`, `HOMEPAGE_EXTERNAL_URL=https://homepage.lan`, `HOMEPAGE_AUTH_SECRET` длиной не менее 32 символов, `HOMEPAGE_OIDC_ISSUER`, `HOMEPAGE_OIDC_CLIENT_ID`, `HOMEPAGE_OIDC_CLIENT_SECRET` и callback `/api/auth/callback/homepage-oidc`. Политика Authentik ограничивает допущенных пользователей. Claim-based RBAC и личные права на каждый виджет этим не предоставляются. Для старой v1 — forward auth.
- **Infisical:** OIDC/auth secret через env; widget keys — `HOMEPAGE_VAR_*` либо `HOMEPAGE_FILE_*`, где файл содержит значение для подстановки в конфигурацию. Виджеты обращаются к сервисам от сервера Homepage со своими credentials; права пользователя Authentik туда не передаются.
- **Проверка:** вход разрешённой группы, отказ чужой, защита API, работа server-side widgets; ключи не попадают в browser response. Перечитывание изменённого secret file проверяется на выбранной версии, при необходимости выполняется restart. Widget keys выдаются только на чтение нужных данных.
- **Источники:** [installation and auth](https://gethomepage.dev/installation/), [env and file secrets](https://gethomepage.dev/installation/docker/), [ориентир v2.8.0](https://github.com/gethomepage/homepage/releases/tag/v2.8.0).

### ntfy

- **Authentik:** у текущей self-hosted конфигурации native OIDC/SSO не подтверждён. Browser UI можно закрыть прокси, но для персональных topic ACL нужны собственные ntfy users/tokens. Роли `user` и `admin` остаются внутри ntfy; внешний login не создаёт их автоматически.
- **Infisical:** publisher/subscriber tokens, SMTP/S3 credentials и web-push private key выдаются серверу и конкретным клиентам. Server config поддерживает `auth-users`, `auth-access`, `auth-tokens`; ротация токенов включает их создание/отзыв в ntfy, а не только замену значения в Infisical. Изменение web-push key влияет на существующие подписки.
- **Проверка:** явно задать `auth-default-access=deny-all` и topic ACL. Один лишь настроенный auth-file не гарантирует запрет анонимного pub/sub. Проверить browser UI, CLI/mobile/SSE/WebSocket по native tokens без 302, запись только в разрешённый topic и отказ старому отозванному token.
- **Источники:** [server config and ACL](https://docs.ntfy.sh/config/), [server.yml](https://github.com/binwiederhier/ntfy/blob/main/server/server.yml), [access tokens](https://docs.ntfy.sh/publish/#access-tokens).

### Portainer CE

- **Authentik:** использовать Custom OAuth с authorization/token/userinfo endpoints Authentik и scopes `openid profile email`. Redirect URL — внешний адрес Portainer согласно его OAuth-настройкам. Custom OAuth доступен в CE; автоматическую синхронизацию team membership, скрытие внутреннего login и расширенный RBAC нельзя считать бесплатными возможностями CE. Базовый доступ к environments назначается внутри Portainer.
- **Infisical:** OAuth client secret, registry credentials и API tokens хранятся в Infisical как источнике и применяются через настройки/API Portainer. Наличие центрального vault не исключает копию в БД Portainer; готовая live-подстановка всех этих полей из env не подтверждена. Machine/API tokens выдаются отдельно по нужным операциям.
- **Проверка:** первый OAuth login обычного пользователя, доступ только к назначенному environment; обычный пользователь не получает управление всеми контейнерами. Проверить API без browser login и сохранённый emergency admin. Доступ Portainer к Docker API согласуется отдельно и не возникает вследствие SSO.
- **Источники:** [OAuth configuration](https://docs.portainer.io/admin/settings/authentication/oauth), [CE custom provider в исходниках](https://github.com/portainer/portainer/blob/release/2.45/app/portainer/oauth/components/oauth-settings/oauth-settings.html), [feature restrictions](https://github.com/portainer/portainer/blob/release/2.45/app/react/portainer/feature-flags/feature-flags.service.ts).

### Authentik

- **Вход:** собственные authentication flows и MFA; отдельный emergency administrator. Его login, discovery и outpost authentication flow нельзя оборачивать собственным forward auth. Локальный admin нужен независимо от SSO downstream-приложений.
- **Infisical:** секреты OIDC clients downstream-приложений можно хранить централизованно и доставлять потребителям. Создание/ротация самого client secret в Authentik требует изменения provider через UI/API; запись значения в Infisical этого не делает. Корневой `AUTHENTIK_SECRET_KEY`, начальные DB credentials и recovery-доступ остаются доступны вне Infisical для восстановления.
- **Проверка:** MFA и policy deny для нового приложения, стабильный issuer, discovery/JWKS из контейнеров, повторный вход без запроса пароля при действующей сессии, аварийное восстановление при остановленном Infisical. Outpost разворачивается без выдачи Docker socket по умолчанию.
- **Источники:** [OIDC provider](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/), [Docker Compose](https://docs.goauthentik.io/install-config/install/docker-compose/), [recovery](https://docs.goauthentik.io/troubleshooting/login/).

### Infisical

- **Authentik:** General OIDC SSO требует self-hosted license; SAML также платный. Callback `/api/v1/sso/oidc/callback`, внешний `SITE_URL`, Authentik discovery, client ID/secret и согласованные email claims. Без лицензии прокси перед email/password login даёт внешний периметр и два входа, а не полноценный SSO.
- **Email-домен:** текущий SSO workflow требует подтверждения email-домена DNS TXT-записью `_infisical-verification.<email-domain>`. Windows `hosts` её не заменяет. Можно сохранить локальные UI URL `.lan`, используя реальные email на управляемом домене. Работу с фиктивными email вида `user@example.lan` без проверяемого домена нельзя обещать.
- **Секреты:** PostgreSQL/Redis credentials, `ENCRYPTION_KEY`, `AUTH_SECRET` и recovery-материалы нужны независимо от собственного vault. Machine identities используют API Universal Auth, а не interactive SSO. Базовые роли доступны бесплатно; custom roles и отдельные расширенные функции требуют лицензии. При EE проверить поведение license expiry и доступность license server либо условия offline license.
- **Проверка:** Organization Admin входит через Authentik, неразрешённый пользователь отклоняется; machine identity читает только свой проект без браузерной сессии. Проверить `/login/admin` для Organization Admin с паролем при отказе IdP: одного Server Admin недостаточно. Обязательный SSO включается после этого теста. Проверить восстановление vault с БД и внешней копией encryption key.
- **Источники:** [General OIDC](https://infisical.com/docs/documentation/platform/sso/general-oidc), [официальное описание paid gate](https://github.com/Infisical/infisical/blob/main/docs/documentation/platform/sso/general-oidc/overview.mdx), [SSO and emergency access](https://infisical.com/docs/documentation/platform/sso/overview), [email verification](https://infisical.com/docs/documentation/platform/email-domain), [EE licensing](https://infisical.com/docs/self-hosting/ee).

### Kopia

- **Authentik:** подтверждённый штатный server mode использует собственную HTTP Basic/server-control аутентификацию и repository users, включая htpasswd. Готовый OIDC/trusted-header login не подтверждён. Authentik защищает browser UI, а нативная проверка Kopia сохраняется; это может дать второй вход. Не использовать отключение пароля сервера как автоматическую настройку SSO.
- **Infisical:** repository password, credentials backend-хранилища, HTTP/server-control credentials и credentials клиентов. Доставка — через поддерживаемые env/config файлы, например `KOPIA_PASSWORD` для пароля repository; конкретный способ передачи server credentials сверяется с версией. Пароль repository и backend credentials также сохраняются в независимом recovery-наборе.
- **Проверка:** защищён UI, backup-клиент подключается без browser login; права клиента ограничены его данными, административный control API недоступен обычному клиенту. На отдельном тестовом repository проверить backup и restore после ротации credentials. Восстановление резервных копий должно оставаться возможным при недоступных Authentik/Infisical.
- **Источник:** [server start и способы аутентификации](https://kopia.io/docs/reference/command-line/common/server-start/).

### Verdaccio

- **Authentik:** штатная аутентификация — plugin-based, по умолчанию htpasswd. Прокси даёт общий вход к browser UI, но не превращает Authentik identity в npm registry user. Полноценный OIDC требует выбора, проверки совместимости и сопровождения стороннего auth plugin; готовую поддержку core не предполагаем.
- **Infisical:** npm publish/read tokens, credentials upstream registry и plugin client secret выдаются соответствующим процессам/конфигурации. htpasswd и token-signing material registry — сохраняемое состояние; источник, способ обновления и резервирования определяются выбранным plugin. Tokens CI доставляются в временный npm config без сохранения в Git.
- **Проверка:** UI закрыт; `npm login`, install и publish работают по native registry auth без HTML/302, анонимная публикация запрещена. Read-only token не публикует пакет, отозванный token не работает. Маршруты npm API защищаются реальной registry auth; исключение их из browser gateway само по себе прав не даёт.
- **Источники:** [authentication](https://www.verdaccio.org/docs/authentication/), [plugins](https://www.verdaccio.org/docs/plugins/).

### zot

- **Authentik:** нативный generic OIDC для UI подтверждён, в том числе примером релиза v2.1.10: `http.auth.openid.providers.oidc`, issuer и credentials file. Права registry определяются `accessControl`; наличие username/group claim mapping нужно сверить с выбранным релизом. OCI login/push/pull не используют браузерную cookie OIDC.
- **Infisical:** Agent формирует `credentialsFile` с client ID/secret и `sessionKeysFile`; выдаёт registry API keys/robot credentials CI, credentials object storage и TLS material по выбранной конфигурации. Session keys сохраняются согласованно с состоянием сессий. API key и OIDC access token нельзя объявлять взаимозаменяемыми без проверки поддерживаемого registry auth flow.
- **Проверка:** UI login через Authentik, read/write права на отдельные repositories, отказ неизвестной группе; Docker/OCI client login, push и pull без 302. После ротации машинного ключа новый работает, старый отклоняется. Выбрать полный образ с UI по условиям каталога.
- **Источники:** [OIDC example v2.1.10](https://github.com/project-zot/zot/blob/v2.1.10/examples/config-openid.json), [current claim mapping example](https://github.com/project-zot/zot/blob/main/examples/config-openid-claim-mapping.json), [current workload identity flow](https://github.com/project-zot/zot/blob/main/examples/README-OIDC-WORKLOAD-IDENTITY.md).

### OWASP ZAP

- **Authentik:** защищать WebSwing и его соединения через nginx. Это общий desktop UI ZAP в браузере; персональный OIDC login и пользовательский RBAC самого ZAP не подтверждены. Отдельным пользователям, которым нужны независимые сессии/проекты, потребуются отдельные экземпляры.
- **Infisical:** API key ZAP, credentials тестовых пользователей, auth tokens целевых стендов и private key тестового CA. Они выдаются конкретной тестовой среде через env/config/files и не попадают в общие отчёты. CA key сохраняется независимо от публичного сертификата; его автоматическая установка в Windows не выполняется.
- **Проверка:** защищены и `/zap`, и WebSwing transport, а API использует API key и network restrictions без browser cookies. Credentials сканируемого приложения не раскрываются через UI/session/report другому пользователю общего экземпляра. Сам факт входа в WebSwing не должен давать анонимный доступ к ZAP API или proxy port.
- **Источники:** [WebSwing usage](https://www.zaproxy.org/docs/docker/webswing/), [официальный исходник инструкции](https://github.com/zaproxy/zaproxy-website/blob/main/site/content/docs/docker/webswing.md).

## Порядок проверки в Docker

1. **Выбрать границы прототипа.** Закрепить версии ещё не выбранных образов и решить, где приобретается SSO license, где допустим второй login, а где нужен персональный RBAC. Для SpecWeave и SpecForge сначала подтвердить контейнерное размещение. Эти решения не требуют менять состав каталога.
2. **Подготовить входной слой.** Отдельно спланировать HTTPS и доверие сертификатам, проверить публичные имена из браузера и контейнеров. Системные изменения Windows выполняет пользователь. Проверки HTTP health текущего стенда не засчитываются как SSO-проверки.
3. **Запустить основы секретов и identity.** Infisical с независимыми начальными ключами, затем Authentik с MFA и recovery. Для первого потребителя создать проект с тестовым секретом и отдельную Machine Identity; убедиться в отказе доступа к чужому проекту.
4. **Проверить три вида интеграции.** Нативный login, например Grafana; proxy-only UI, например StrictDoc; worker job с секретом, например Windmill. Перед настройкой остальных снять общие вопросы cookies, API routes и применения ротации.
5. **Проверить остальные сервисы по карточкам.** Для каждого фиксируются tag/digest, редакция, способ входа, redirect URI, mapping прав, machine routes, secret destinations и способ применения новой версии. Неподтверждённые возможности остаются отдельными PoC.
6. **Перенести реальные секреты.** Сохранить текущие encryption keys, проверить доставку, затем убрать активные старые credentials из локальных файлов и отозвать их в целевых системах. Наличие копии нового секрета в Infisical не означает завершения миграции.
7. **Проверить отказ и восстановление.** Остановить Authentik и Infisical по отдельности: новый доступ остаётся закрытым, аварийный доступ управляющих сервисов работает, поведение уже запущенных заданий и сессий измерено. Восстановить тестовые БД и ключи из резервной копии.

Текущая шестая волна каталога подходит для ручного знакомства с Authentik/Infisical. Для проверки сквозной интеграции их нужно поднять раньше потребителей в отдельной последовательности стенда; перенос существующих сервисов выполняется после успешного тестового подключения.

## Критерии готовности интеграции

| Проверка | Достаточное свидетельство |
| --- | --- |
| Вход | Разрешённый пользователь входит через выбранный механизм; запрещённый получает отказ; второй login явно отмечен, если сохраняется |
| Права | Обычный пользователь не получает административные операции; отсутствие app RBAC указано как свойство общего экземпляра |
| Смена доступа | Измерено поведение после удаления группы/блокировки пользователя, отдельно для новой и уже открытой сессии |
| Машинные интерфейсы | API/job/SDK/registry/backup client работает с собственным credential без browser cookies и HTML-редиректов |
| Границы секретов | Machine Identity читает свой проект и получает отказ к чужому; executor получает только нужные secrets |
| Применение ротации | Потребитель действительно использует новое значение; старый credential отозван и больше не принимается |
| Хранение копий | Известны env/files/DB/logs/backups, где остаётся credential; тестовое значение не раскрывается пользователю UI или в отчётах |
| Восстановление | Проверены независимый старт и recovery Authentik/Infisical, а также restore с сохранёнными encryption keys |

Результаты будущих запусков, обезличенные журналы и протоколы проверки сохраняются в [data/](../data/) отдельно от этой спецификации. Документ описывает совместимость и план приёмки; перечисленные сценарии не отмечены выполненными до проверки на стенде.
