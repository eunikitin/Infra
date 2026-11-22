# Запуск инфраструктуры

Корневой [compose.yaml](../compose.yaml) остаётся точкой входа общих команд и сценариев запуска. Модульный вариант расположен в [compose/](compose/): основной [compose.yaml](compose/compose.yaml) собирает рабочие сервисы через `include`, а [compose.tests.yaml](compose/compose.tests.yaml) подключает основной стек и проверки. Каталог приложений и их домены — в [Services.md](../product/Services.md).

В модульном варианте определения контейнеров редактируются по компонентам: [PKI](compose/services/pki.yaml), [nginx](compose/services/nginx.yaml), [Dagu](compose/services/dagu.yaml), [Windmill](compose/services/windmill.yaml), [LiteLLM](compose/services/litellm.yaml), [Authentik](compose/services/authentik.yaml), [Infisical](compose/services/infisical.yaml), [OpenBao](compose/services/openbao.yaml) и [Vault](compose/services/vault.yaml). Базы данных, worker и инициализаторы находятся в файле своего приложения; `security-verify` и `tls-verify` — отдельно в [security.yaml](compose/tests/security.yaml) и [tls.yaml](compose/tests/tls.yaml), с профилем `verification`.

Общая настройка журналов хранится в [includes/logging.yaml](compose/includes/logging.yaml), подключение публичного CA и переменные доверия — в [includes/cert.yaml](compose/includes/cert.yaml). Сервисы наследуют эти шаблоны через [`extends`](https://docs.docker.com/compose/how-tos/multiple-compose-files/extends/): YAML-якоря действуют только внутри своего файла. Шаблоны служат для наследования и сами не добавляют контейнеры в стек.

Подключения через `include` сохраняют собственную папку каждого фрагмента как базу относительных путей. Пути к конфигурациям, env-файлам, сборкам, данным и шаблонам `extends` записаны с учётом расположения соответствующего файла. Обе новые точки входа используют имя проекта `infra` и те же [data/](../data/); тестовый файл дополняет существующий стенд проверками, без отдельной копии данных. Для выбора модульной сборки нужно явно указать её файл через `-f`.

Переход к [целевой структуре](STRUCTURE.md) начат с [CA](services/step-ca/README.md), инициализаторов сервисов и [проверок инфраструктуры](tests/README.md). Упаковка и инструкции [LiteLLM](services/litellm/README.md) находятся в [services/litellm/](services/litellm/); действующие конфиги LiteLLM, OpenBao, Vault и шаблон сертификата CA перенесены в [environment/](environment/).

Принято дальнейшее разделение корневых каталогов по [STRUCTURE.md](STRUCTURE.md): локальные `.env`, токены и приватные ключи — в целевой `secrets/<component>/`, файловые журналы — в целевой `logs/<component>/`, базы, Raft OpenBao, state и сохраняемые результаты — в [data/](../data/), код и безопасные шаблоны — в [infra/](./). Базовые секреты пользователь сохраняет в независимом Bitwarden и вручную создаёт первоначальные `.env`; код получает только локальные входные файлы, без автоматического чтения Bitwarden. Будущий bootstrap создаёт недостающие рабочие credentials и сохраняет существующие при повторном запуске; ротация выполняется явно.

Корневые `secrets/` и `logs/` исключены из Git. Для [PostgreSQL для state OpenTofu](services/tofu-state/README.md) используется `secrets/tofu-state/.env`; первоначальный `POSTGRES_PASSWORD` пользователь задаёт вручную. Существующие файлы других компонентов, mounts и потребители ещё не перенесены. Команды ниже сохраняют действующие пути; их миграция выполняется отдельно с сохранением значений и проверками. State OpenBao перенесён в PostgreSQL; state и планы остаются без шифрования, включая секреты. Разделение каталогов не исключает конфиденциальных данных в state и хранилище OpenBao.

Для желаемой конфигурации платформы выделен [environment/](environment/): настройки разных форматов группируются по компонентам, включая OpenTofu, нативные конфиги, workflows и профили агентов. Матрица способов настройки и будущий Configuration Reconciler — в [InfrastructureAsCode.md](../InfrastructureAsCode.md). Оба варианта Compose подключают [LiteLLM config.yaml](environment/litellm/config.yaml), [openbao.hcl](environment/openbao/openbao.hcl), [vault.hcl](environment/vault/vault.hcl) и [server.tpl](environment/step-ca/templates/server.tpl) из нового каталога только для чтения. Конфиги nginx и Dagu пока остаются в прежних каталогах, Dagu workflows — в [data/dagu/](../data/dagu/). Образы исполнительных сред находятся в [runtimes/](runtimes/); упаковка/bootstrap/миграции относятся к [services/](services/).

Отдельный PostgreSQL запущен через [Compose-сервис](compose/services/tofu-state.yaml) `tofu-state-postgres` и независимую [точку запуска](compose/compose.tofu-state.yaml). То же определение включено в оба общих Compose-файла под профилем `tofu-state`, поэтому обычный запуск всех сервисов не стартует эту БД. PostgreSQL `18.7-trixie` закреплён по digest, данные подключаются из `data/tofu-state/postgres/`, доступ возможен только во внутренней сети `infra_tofu-state` без публикации порта на хост. Сервис `healthy`; вход в БД `opentofu` с паролем из первоначального [.env](../secrets/tofu-state/.env) по Docker TCP проверен, политика перезапуска — `unless-stopped`. State трёх ресурсов OpenBao находится в схеме `openbao_base`. Подготовка БД описана в [инструкции PostgreSQL](services/tofu-state/README.md), работа со state — в [инструкции OpenBao stack](environment/openbao/stacks/base/README.md).

Собственный DNS-сервер не используется. Пользователь вручную добавляет локальные имена в системный `hosts`; конфигурация не изменяет Windows, роутер или VPN.

## Адреса

- `infra.lan` и `nginx.lan` — проверочная страница nginx.
- [dagu.lan](https://dagu.lan), [windmill.lan](https://windmill.lan), [litellm.lan/ui](https://litellm.lan/ui), [authentik.lan](https://authentik.lan) и [infisical.lan](https://infisical.lan) — интерфейсы добавленных приложений.
- `<сервис>.lan` — адрес приложения из каталога. Для ещё не подключённых сервисов nginx отвечает HTTP 503 с его названием.
- Неизвестный HTTP Host получает 404. Готовый список имён для ручного добавления находится в [hosts.example](hosts.example).

Сервисы используют прямые имена второго уровня, например `dagu.lan`; `infra.lan` — только адрес проверочной страницы. В примере `hosts` указан `127.0.0.1`, соответствующий публикации nginx на `127.0.0.1:443`: браузер и Docker работают на одной машине. Порт `127.0.0.1:80` перенаправляет известные сервисы на HTTPS. Для отдельного сервера нужны его постоянный LAN-IP в `hosts` и публикация nginx на соответствующем LAN-интерфейсе в Compose.

Внутри Compose сохраняется встроенное разрешение имён Docker: nginx обращается к backend-контейнерам по именам `dagu`, `windmill` и `litellm`. Алиасы `dagu.lan`, `windmill.lan`, `litellm.lan`, `infra.lan` и `nginx.lan` ведут на nginx внутри сети Docker. Это не отдельный DNS-сервис домашней сети.

## Запуск вручную

Нужен уже установленный и работающий Docker с Linux containers и Docker Compose версии 2.30.0 или новее: текущая конфигурация использует `include`, `env_file.required` и `env_file.format: raw` для входа PostgreSQL state. Все сервисы, включая CA, работают в Docker. Порты `127.0.0.1:80` и `127.0.0.1:443` должны быть свободны.

Если раньше пользователь указывал CoreDNS как системный DNS или DNS на роутере, сначала следует самостоятельно вернуть обычную настройку DNS. После удаления его контейнера прежний адрес DNS перестанет отвечать.

Из корня репозитория:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/https.ps1
docker compose ps
```

Скрипт [https.ps1](https.ps1) создаёт каталоги данных и отсутствующие локальные секреты Windmill и LiteLLM, инициализирует CA, выпускает сертификат и запускает Compose с ожиданием готовности. Технические env-файлы Authentik и Infisical подготавливаются отдельно; их аккаунты и настройки через API скрипт не создаёт. Повторный запуск сохраняет существующий CA, секреты и базы. Инструкции приложений: [Authentik](#authentik-ручная-настройка), [Infisical](services/infisical/README.md), [Windmill](windmill/README.md), [LiteLLM](services/litellm/README.md). Файлы секретов исключены из Git.

После подготовки CA, каталогов данных и локальных env-файлов модульный вариант можно запустить из корня репозитория:

```powershell
docker compose -f infra/compose/compose.yaml up -d --wait
docker compose -f infra/compose/compose.yaml ps
```

Полные проверки того же работающего стенда через тестовую точку входа выполняются после ручной настройки Authentik gateway для Dagu. `tls-verify` требует HTTP 302 в Authentik для Dagu; до настройки provider, application и встроенного outpost этот тест, как и браузерный сценарий Dagu, может завершаться ошибкой. Infisical доступен с собственной авторизацией и проверяется без сессии Authentik.

```powershell
docker compose -f infra/compose/compose.tests.yaml --profile verification run --rm --build security-verify
docker compose -f infra/compose/compose.tests.yaml --profile verification run --rm tls-verify
```

После первого запуска установите [root_ca.crt](../data/pki/trust/root_ca.crt) в Windows вручную по инструкции ниже. Выпуск и продление серверных сертификатов, reload nginx и доверие CA в контейнерах настраиваются автоматически; подробности — в [инструкции PKI](services/step-ca/README.md).

Если nginx уже работал до добавления приложений, после `up -d` применить обновлённые маршруты:

```powershell
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

Образы имеют фиксированные версии и скачиваются при запуске, если отсутствуют локально. Состояние CA и сертификаты сохраняются между запусками. Автоматический перезапуск приложений отключён; режим работы фонового продления сертификатов описан в [инструкции PKI](services/step-ca/README.md).

## Первый вход

- Authentik: открыть [authentik.lan](https://authentik.lan/); при чистой установке сайт направит в штатный мастер, где данные администратора задаются вручную. Дальнейшая настройка описана [ниже](#authentik-ручная-настройка).
- [Infisical](services/infisical/README.md): открыть [infisical.lan](https://infisical.lan/) и создать администратора в первоначальном мастере самого Infisical. Проекты, секреты и машинные доступы настраиваются пользователем.
- [Dagu](dagu/README.md): после ручной настройки Authentik gateway открыть [dagu.lan](https://dagu.lan); браузерный доступ защищён Authentik.
- [Windmill](windmill/README.md): первый вход `admin@windmill.dev` / `changeme`; в мастере заменить стандартную учётную запись своими данными, проверить Base URL `https://windmill.lan`, затем создать workspace. Это пароль приложения, не пароль PostgreSQL.
- [LiteLLM](services/litellm/README.md): открыть [litellm.lan/ui](https://litellm.lan/ui), логин `admin`, пароль — `UI_PASSWORD` из локального [.env](services/litellm/.env). Он отличается от master key API. Реальные модели и MCP-серверы пока не подключены.
- [OpenBao](services/openbao/README.md): открыть [openbao.lan/ui/](https://openbao.lan/ui/). Сервер запускается без инициализации и unseal; дальнейшая настройка выполняется пользователем. [MCP для OpenBao](services/openbao-mcp/README.md) включается профилем `mcp` и доступен на [127.0.0.1:3002/mcp](http://127.0.0.1:3002/mcp), без автоматически созданного токена и подключения клиентов.
- [HashiCorp Vault](services/vault/README.md): открыть [vault.lan/ui/](https://vault.lan/ui/). Сервер запускается без инициализации и unseal. [MCP для Vault](services/vault-mcp/README.md) включается профилем `mcp` и доступен на [127.0.0.1:3003/mcp](http://127.0.0.1:3003/mcp); токены и клиентские подключения пользователь настраивает самостоятельно.

Порты Dagu, Windmill, LiteLLM и PostgreSQL доступны только внутри Compose. nginx проксирует запросы, WebSocket и потоковые ответы. Ключи агентов, доступ к Docker хоста и реальные проекты не подключены.

## Authentik: ручная настройка

Authentik запускается штатными server, worker и PostgreSQL. Перед запуском подготовьте [data/authentik/.env](../data/authentik/.env): `POSTGRES_PASSWORD` и `AUTHENTIK_POSTGRESQL__PASSWORD` должны содержать один и тот же случайный пароль БД, а `AUTHENTIK_SECRET_KEY` — отдельный случайный ключ приложения. Параметры подключения к БД заданы в Compose. Этот файл содержит только технические секреты контейнеров и исключён из Git; логин и пароль администратора в нём не хранятся. Сохраняйте его вместе с [данными Authentik](../data/authentik/).

После чистого запуска откройте [https://authentik.lan/](https://authentik.lan/): сайт направит в штатный мастер через `/setup`. Пройдите мастер, затем настройте нужных пользователей, группы и политики в интерфейсе Authentik. Для установленной версии `2026.8.6` первоначальная настройка начинается с корня сайта, который создаёт необходимое состояние мастера. Если мастер уже завершён, используйте обычный вход. Infra не задаёт пароль администратора, не создаёт приложения и providers и не запускает внешние скрипты настройки Authentik.

Для Dagu в nginx сохранён forward auth через встроенный outpost Authentik. Вручную создайте proxy provider и application для `https://dagu.lan`, назначьте приложение встроенному outpost и настройте политики доступа. Пока эта настройка не выполнена, gateway закрывает доступ к Dagu и может возвращать ошибку вместо страницы входа. Первоначальный мастер Authentik доступен напрямую через [authentik.lan](https://authentik.lan/). Infisical использует собственную авторизацию и доступен по [infisical.lan](https://infisical.lan/) независимо от настройки Authentik.

[MCP для Authentik](services/authentik-mcp/README.md) запускается отдельно профилем `mcp` после ручного создания API token. HTTP endpoint доступен только на [127.0.0.1:3000](http://127.0.0.1:3000/). Подключение Codex задано в проектном [.codex/config.toml](../.codex/config.toml); для существующей сессии перезапустите расширение Codex через **Restart extension**, как описано в [официальной документации OpenAI](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

[MCP для Infisical](services/infisical-mcp/README.md) также запускается профилем `mcp`, после ручного создания Machine Identity с Universal Auth и заполнения `data/infisical/mcp.env`. Streamable HTTP доступен только на [127.0.0.1:3001/mcp](http://127.0.0.1:3001/mcp); подключение `infisical` добавлено в тот же проектный [.codex/config.toml](../.codex/config.toml). Его healthcheck проверяет MCP-протокол; credentials и права доступа к API проверяются при реальных обращениях к Infisical.

## Проверка без изменения Windows

После запуска контейнеров HTTPS можно проверить без редактирования системного `hosts` и установки CA в Windows. `--cacert` задаёт доверенный корень для этого запроса, сохраняя проверку сертификата и имени:

```powershell
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve infra.lan:443:127.0.0.1 https://infra.lan/healthz
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve dagu.lan:443:127.0.0.1 -i https://dagu.lan/api/v1/health
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve windmill.lan:443:127.0.0.1 -i https://windmill.lan/api/health/status
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve litellm.lan:443:127.0.0.1 -i https://litellm.lan/health/readiness
curl.exe --ssl-revoke-best-effort --cacert ./data/pki/trust/root_ca.crt --resolve kandev.lan:443:127.0.0.1 -i https://kandev.lan/
curl.exe --resolve unknown.lan:80:127.0.0.1 -i http://unknown.lan/
```

Ожидается HTTP 200 для nginx, Windmill и LiteLLM на health-адресах; защищённый Dagu без сессии перенаправляет в Authentik после ручной настройки gateway, а до неё может отвечать ошибкой. Для Kandev ожидается HTTP 503, для неизвестного HTTP Host — 404. Неизвестные HTTPS-имена не получают доверенный сертификат. Во время инициализации приложения nginx может отвечать 502; состояние проверять через `docker compose ps` и журналы. Доверие CA в реальных контейнерах проверяет [tests/integration/https/verify.ps1](tests/integration/https/verify.ps1). Проверка health не заменяет ручное знакомство с интерфейсом.

Для Windows curl с Schannel здесь указан [`--ssl-revoke-best-effort`](https://curl.se/docs/manpage.html#--ssl-revoke-best-effort): локальный CA не публикует CRL, поэтому отсутствие или недоступность сведений об отзыве не блокирует проверку. Цепочка доверия, имя сервера и срок действия сертификата продолжают проверяться. Отключать проверку через `-k` не требуется.

## Что пользователь меняет в Windows самостоятельно

Чтобы открывать домены в браузере без `--resolve`, пользователь добавляет нужные строки из [hosts.example](hosts.example) в `C:\Windows\System32\drivers\etc\hosts`, сохраняя существующие записи файла. На другом компьютере вместо `127.0.0.1` нужен LAN-IP сервера: loopback указывает на сам клиент.

`hosts` не поддерживает wildcard: каждое имя указывается явно. При добавлении приложения обновляются каталог, конфигурация nginx, пример `hosts` и вручную записи на клиентах.

После первого запуска откройте [root_ca.crt](../data/pki/trust/root_ca.crt), выберите «Установить сертификат», затем «Текущий пользователь» → «Поместить все сертификаты в следующее хранилище» → «Доверенные корневые центры сертификации». Подтвердите установку и перезапустите браузер, если он уже был открыт. Устанавливается публичный корневой сертификат; приватные ключи CA импортировать и передавать другим клиентам не нужно. Для каждого дополнительного устройства доверие настраивается отдельно. Корень сохраняется, поэтому обычные перезапуски и продление серверных сертификатов повторной установки не требуют.

Записи `hosts` обслуживают локальные имена. За маршрутизацию внешнего трафика и DNS при включённом VPN отвечает VPN-клиент; сами записи не гарантируют отсутствие всех утечек. Системный `hosts`, параметры адаптеров, firewall и хранилище сертификатов агент не изменяет.

## Остановка и данные

```powershell
docker compose logs --tail 50
docker compose down
```

nginx сохраняет access/error logs в [data/nginx/](../data/nginx/); содержимое каталога исключено из Git. CA, его ключи, публичный корень и серверные сертификаты сохраняются в [data/pki/](../data/pki/) и также исключены из Git. Удаление CA создаст другую цепочку доверия и потребует повторной установки корня; для восстановления сохраняйте защищённую резервную копию состояния PKI.

Состояние Dagu сохраняется в [data/dagu/](../data/dagu/). PostgreSQL, кеш и журналы Windmill — в [data/windmill/](../data/windmill/). PostgreSQL LiteLLM — в [data/litellm/postgres/](../data/litellm/postgres/). Остановка через `down` эти каталоги не удаляет. Для переноса Windmill и LiteLLM сохранять локальные `.env` с секретами; рабочие данные не заменяют согласованную резервную копию БД. Для LiteLLM особенно важно сохранить `LITELLM_SALT_KEY`, которым зашифрованы credentials провайдеров.

Новая конфигурация nginx применяется после `docker compose exec nginx nginx -t` и `docker compose exec nginx nginx -s reload`; эти команды выполняет пользователь после запуска.

## Граница готовности

21.11.2026 проверены HTTPS для всех 28 имён из каталога, HTTP→HTTPS, health приложений, доверие Python/Node/curl/Go в контейнерах и настоящее Python-задание Windmill. Принудительная смена серверного сертификата подтвердила автоматический reload nginx без перезапуска контейнера и без смены корня; повторный общий запуск сохранил CA и текущий сертификат. Изолированные проверки PKI включают ограничения выдачи, восстановление после истечения сертификата и отказ при неполном состоянии CA. Процедуры — в [инструкции PKI](services/step-ca/README.md) и [проверках клиентов](tests/integration/https/README.md).

Приведённые результаты относятся к стенду до сброса Authentik. Полные `tls-verify` и браузерные проверки текущей конфигурации требуют повторного запуска после ручной настройки gateway Dagu; прежние проверки входа и политик доступа её больше не подтверждают. [Браузерные проверки](tests/e2e/access/README.md) проверяют защиту Dagu без создания пользователей; проверки входа и доступа требуют явно переданной тестовой учётной записи. Страница и публичное состояние настройки Infisical проверяются чтением без сессии Authentik: тест не создаёт администратора и не входит в Infisical. Безопасный отчёт `data/security/browser-summary.json` создаётся браузерной проверкой; результат проверки продления сертификатов — [tls-renewal-summary.json](../data/security/tls-renewal-summary.json). Реальные модели, MCP-серверы, сложные workflows и локальная сеть при включённом VPN остаются за границами этих проверок. Доверие Windows пользователь устанавливает вручную; системный `hosts` и настройки Windows автоматически не изменяются.
