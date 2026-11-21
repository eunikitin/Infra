# Authentik: локальный вход в Dagu и Infisical

Используется `ghcr.io/goauthentik/server:2026.8.6`: стабильный release tag, проверенный по официальному репозиторию. Server и worker используют одну версию. PostgreSQL обслуживает данные, сессии, кеш и очередь задач; Redis для этой версии не нужен. Сервисы подключены в общем [Compose](../../compose.yaml); напрямую на Windows Authentik не устанавливается.

Внешний адрес — `https://authentik.lan`. nginx завершает TLS и публикуется только на loopback. Сертификат выдаёт локальный CA; доверие этому CA в Windows и других клиентских средах настраивается пользователем по [общей инструкции](../README.md). Proxy Provider использует HTTPS `external_host`, поэтому cookie outpost получает `Secure`.

## Что создаёт настройка

[bootstrap.py](./bootstrap.py) запускается в одноразовом контейнере `authentik-bootstrap` и использует API v3. Первоначальный пользователь `akadmin`, пароль и API token создаются штатным bootstrap Authentik worker при первом запуске БД.

Скрипт ждёт `akadmin`, стандартные flows и embedded outpost, затем создаёт:

| Объект | Настройка |
| --- | --- |
| `infra-admins` | Группа доступа к управляющим панелям; включает `akadmin`, сама по себе не даёт superuser Authentik |
| `infra-operators`, `infra-viewers` | Пустые группы для последующего явного назначения прав; сейчас доступа к двум панелям не дают |
| `infra-dagu` | Application и Proxy Provider `forward_single`, `external_host=https://dagu.lan` |
| `infra-infisical` | Application и Proxy Provider `forward_single`, `external_host=https://infisical.lan` |
| Application policies | Единственный group binding на `infra-admins` для каждой панели |
| Embedded outpost | Обе панели, публичный Authentik URL, без Docker/Kubernetes integration и Docker socket |

Провайдеры используют host-only cookies, не включают `skip_path_regex`, не подставляют HTTP Basic credentials и не перехватывают `Authorization` Infisical. Browser UI и API-запросы UI Infisical проходят через один gateway. Самописные bootstrap/renderer-контейнеры Infisical удалены; будущий машинный доступ настраивается пользователем отдельно. Публичного исключения `/api` для обхода gateway нет.

Dagu с `auth.mode=none` предоставляет допущенному пользователю возможности общего экземпляра: группы viewer/operator не превращаются в роли Dagu. В Infisical после gateway остаётся собственный email/password login. Платный native OIDC/SAML Infisical не включается.

MFA не включается автоматически до регистрации второго фактора пользователем. Зарегистрировать его можно после первого входа в пользовательских настройках Authentik; обязательность MFA требует отдельной настройки flow и проверки recovery.

## Переменные и постоянные данные

Файлы начальных секретов создаёт [инициализатор Authentik](../services/authentik/init.ps1), вызываемый общим [сценарием запуска](../https.ps1), в игнорируемом Git каталоге `data/bootstrap/`. Общие функции находятся в [services/bootstrap.ps1](../services/bootstrap.ps1). Инициализатор сохраняет существующие credentials и общую схему состояния; Infisical настраивается пользователем вручную. Не публиковать содержимое начальных файлов в журналах и сообщениях.

| Контейнер | Входные данные |
| --- | --- |
| `authentik-db` | Собственный `authentik-db.env` с PostgreSQL credentials |
| `authentik`, `authentik-worker` | `authentik.env`: `AUTHENTIK_SECRET_KEY`, `AUTHENTIK_POSTGRESQL__HOST=authentik-db`, `__NAME=authentik`, `__USER=authentik`, `__PASSWORD` |
| `authentik-worker` | Дополнительно `authentik-bootstrap.env`: `AUTHENTIK_BOOTSTRAP_PASSWORD`, `AUTHENTIK_BOOTSTRAP_EMAIL=admin@infra.local`, `AUTHENTIK_BOOTSTRAP_TOKEN` |
| `authentik-bootstrap` | `authentik-api.env` только с API token; `AUTHENTIK_URL=http://authentik:9000`, `PUBLIC_URL=https://authentik.lan`; необязательный `AUTHENTIK_BOOTSTRAP_TIMEOUT`, по умолчанию 300 секунд |

`AUTHENTIK_BOOTSTRAP_*` читаются штатным worker при первом старте и не сбрасывают существующий пароль/token при повторном запуске. Удаление БД не является способом повторного применения конфигурации. API token даёт права `akadmin`: он не передаётся nginx, приложениям или outpost. Пароль `akadmin` получает только worker, bootstrap API-контейнер получает отдельный файл только с токеном; server эти bootstrap credentials не нужны.

Рекомендуемые mounts и зависимости для [Compose](../../compose.yaml):

- PostgreSQL: `data/authentik/postgres:/var/lib/postgresql/data`, собственная изолированная backend-сеть; healthcheck `pg_isready -U authentik -d authentik`.
- Server и worker: общий `data/authentik/storage:/data`. Не добавлять старый mount `/media` из примеров предыдущих выпусков и не монтировать `/var/run/docker.sock`.
- Server: `command: server`, доступен nginx по `authentik:9000`, без опубликованного host-порта; backend-сеть с БД и web-сеть с nginx. Healthcheck `[CMD, ak, healthcheck]`.
- Worker: `command: worker`, доступ к БД и web-сети, где публичный `authentik.lan` является Docker alias nginx. Healthcheck `[CMD, ak, healthcheck]`. Не монтировать локальное время: Authentik работает в UTC.
- Bootstrap: Python-контейнер, `./infra/authentik:/bootstrap:ro`, `command: [python, /bootstrap/bootstrap.py]`, зависит от готового server и запущенного worker; `restart: "no"`.

Для server/worker официальный Compose задаёт `shm_size: 512mb`. Wrapper `ak healthcheck` сам читает режим текущего контейнера из временного файла: добавлять аргумент `server` или `worker` не нужно. Оба healthcheck проверены на работающем образе.

nginx должен принимать `authentik.lan` и проксировать Host, `X-Forwarded-Proto`, WebSocket. При его недоступности bootstrap API ещё может работать по внутреннему имени, но полноценный браузерный flow не завершится.

В embedded outpost поле `authentik_host` должно содержать публичный HTTPS URL: закреплённая версия использует его для браузерных OAuth-переходов. `authentik_host_browser` также задаётся публичным URL; подмена `authentik_host` на Docker-имя отправит браузер к недоступному адресу. Внутренние API/backchannel соединения embedded outpost остаются локальными, а bootstrap ходит на `http://authentik:9000`. Нативные OIDC/SAML-клиенты здесь не создаются.

## Повторное применение и приёмка

```powershell
docker compose run --rm authentik-bootstrap
```

Скрипт обновляет только две собственные application/provider-конфигурации и свои group bindings. Он сохраняет остальные providers embedded outpost и членов групп, не меняет пароли и не удаляет пользовательские токены. `akadmin` вновь включается в `infra-admins` при каждом применении; для намеренного удаления этого доступа сначала изменить bootstrap-политику.

При переходе существующего стенда с HTTP повторное применение заменяет только управляемые публичные адреса на HTTPS; объекты providers, приложения, группы и их существующие разрешённые bindings сохраняются. После смены схемы может понадобиться новый браузерный вход. Проверка [browser-smoke.py](../tests/e2e/access/browser-smoke.py) получает только публичный CA из `/run/infra-pki/trust/root_ca.crt`, устанавливает доверие внутри временного контейнера и проверяет HTTPS без отключения проверки сертификатов.

Совпадение имени с чужой группой/application, неожиданная принадлежность provider или дополнительные bindings приводят к ошибке, требующей разбора в Admin UI. Ошибка после создания provider до создания application допускает повторное применение при совпадении ожидаемых режима и адреса. Outpost получает providers после создания access bindings. Не выполнять одновременно несколько экземпляров bootstrap.

В конце проверяется, что embedded outpost загрузил обе панели и отвечает `401` на запрос без браузерной сессии. Успешный init не заменяет проверку браузером:

1. Анонимный вход в Dagu и Infisical перенаправляется в Authentik.
2. `akadmin` проходит gateway; в Dagu нет второго входа, в Infisical остаётся его собственный login.
3. Пользователь без `infra-admins` получает отказ. Подделка `X-authentik-*` не открывает backend.
4. Проверены logout, повторный вход и отсутствие обхода nginx. Публичные машинные запросы без gateway session не получают доступ.
5. При остановленном Authentik nginx закрывает доступ к защищённым маршрутам. Текущие сессии/соединения проверяются отдельно.

## Восстановление

Сохранять согласованную резервную копию PostgreSQL и `AUTHENTIK_SECRET_KEY`, а также исходные bootstrap credentials вне Git и независимо от Infisical. Секреты запуска Authentik не должны зависеть от собственного gateway или от работающего Infisical.

Если flow сломан, локальный оператор с Docker-доступом может выдать короткую recovery-ссылку:

```powershell
docker compose run --rm authentik create_recovery_key 10 akadmin
```

Эта команда выводит секретную ссылку прямого входа на 10 минут. Выполнять её вручную в приватной консоли, не сохранять вывод в общий журнал. Если нужно сменить забытый пароль:

```powershell
docker compose exec authentik ak changepassword akadmin
```

Recovery URL Authentik обслуживается nginx без собственного forward auth. Пароль Infisical и его recovery — независимая процедура. `auth.mode=none` Dagu не включать, пока nginx gateway и запрет обхода не проверены.

## Источники

- [Release 2026.8.6](https://github.com/goauthentik/authentik/releases/tag/version/2026.8.6).
- [Docker Compose installation, закреплённая версия](https://github.com/goauthentik/authentik/blob/version/2026.8.6/website/docs/install-config/install/docker-compose.mdx).
- [Официальный Compose 2026.8.6](https://github.com/goauthentik/authentik/blob/version/2026.8.6/lifecycle/container/compose.yml), [wrapper ak](https://github.com/goauthentik/authentik/blob/version/2026.8.6/lifecycle/ak), [healthcheck CLI](https://github.com/goauthentik/authentik/blob/version/2026.8.6/src/healthcheck.rs).
- [Automated install и bootstrap variables](https://github.com/goauthentik/authentik/blob/version/2026.8.6/website/docs/install-config/automated-install.mdx).
- [Конфигурация PostgreSQL, storage и worker](https://github.com/goauthentik/authentik/blob/version/2026.8.6/website/docs/install-config/configuration/configuration.mdx).
- [HTTP cookies outpost](https://github.com/goauthentik/authentik/blob/version/2026.8.6/internal/outpost/proxyv2/application/session.go).
- [Embedded outpost](https://github.com/goauthentik/authentik/blob/version/2026.8.6/website/docs/add-secure-apps/outposts/embedded/embedded.mdx), [разделение браузерных и внутренних URL](https://github.com/goauthentik/authentik/blob/version/2026.8.6/internal/outpost/proxyv2/application/endpoint.go).
- [nginx forward-auth template](https://docs.goauthentik.io/add-secure-apps/providers/proxy/server_nginx/).
- [Proxy Provider API serializer](https://github.com/goauthentik/authentik/blob/version/2026.8.6/authentik/providers/proxy/api.py), [Outpost API serializer](https://github.com/goauthentik/authentik/blob/version/2026.8.6/authentik/outposts/api/outposts.py).
- [Recovery](https://docs.goauthentik.io/troubleshooting/login/).
