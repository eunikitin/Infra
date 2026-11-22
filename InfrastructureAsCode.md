# Environment as Code для Infra

Описание желаемой среды собираем в [infra/environment/](./infra/environment/) по компонентам и владению ресурсами. В одном каталоге компонента храним его нативные конфиги, управляемые через OpenTofu объекты, workflows и профили запуска. OpenTofu, Compose, CLI и API — способы применения; выбор инструмента не определяет расположение всех настроек.

Это Environment as Code: в Git описываем настройки сервисов, приложения SSO, группы, политики, проекты, интеграции, рабочие процессы и конфигурацию агентов. Форматы сохраняют свой смысл: OpenTofu описывает ресурсы и строит план, Dagu YAML задаёт последовательность действий, нативный конфиг определяет поведение сервера. Совместное хранение не делает их взаимозаменяемыми. Имя этого файла сохраняем как `InfrastructureAsCode.md`.

Возможности сверены с документацией продуктов 22 ноября 2026 года. Матрица описывает направление внедрения и список кандидатов. Первый [OpenTofu stack OpenBao](./infra/environment/openbao/stacks/base/README.md) применён через Docker runtime: OpenTofu `1.13.9` и `hashicorp/vault` `5.13.0` создали namespace `infra`, KV v2 mount `kv` внутри него и секрет `litellm/master-key` в OpenBao `2.7.3`. Чтение namespace и параметров mount через API проверено; значение секрета совпало с исходным ключом LiteLLM при отдельной API-проверке. Повторный plan с refresh всех трёх ресурсов завершился без изменений. Для остальных компонентов исполняемые конфигурации пока не реализованы. Наличие Terraform-провайдера не доказывает его работу с выбранной версией OpenTofu, API и редакцией сервиса. Перед внедрением проверяем установку из реестра, лицензии, нужные ресурсы и import. Провайдеры имеют собственные версии и состав ресурсов: [модель провайдеров OpenTofu](https://opentofu.org/docs/language/providers/).

Целевая архитектура автоматизации и принятые упрощения записаны отдельно в [InfrastructureAutomation.md](./product/InfrastructureAutomation.md). State OpenBao перенесён в backend `pg` [отдельного PostgreSQL](./infra/services/opentofu-state/README.md), схема `openbao_base`: содержимое трёх ресурсов сверено с резервной копией, apply OpenBao не выполнялся. State и сохранённые планы остаются без шифрования, включая секреты. Машинная аутентификация и Dagu workflow остаются следующими этапами.

Согласованный план [секрета LiteLLM](./infra/environment/openbao/stacks/base/secrets.tf) применён: существующий `LITELLM_MASTER_KEY` скопирован в `infra/kv/litellm/master-key`, поле `value`, ресурс `vault_kv_secret_v2.litellm_master_key`. [Исполнитель OpenTofu](./infra/automation/executors/opentofu/openbao.ps1) читает ключ из существующего [окружения LiteLLM](./infra/services/litellm/.env) и передаёт его как sensitive-переменную без значения в конфигурации. Результат: `1 added, 0 changed, 0 destroyed`, ID `kv/data/litellm/master-key`; namespace и mount не менялись. Исходный `.env` не изменён и остаётся источником ключа, LiteLLM на OpenBao не переключён; ротации ключа, перезапуска сервиса и новых прав не было.

После применения выполнен отдельный `Verify`: API вернул HTTP 200, значение совпало с исходным ключом, версия KV-записи — `1`; значение не выводилось. Повторный plan с refresh всех трёх ресурсов пуст. API-сравнение остаётся необходимым: в закреплённой версии провайдера read не обновляет `data_json`, поэтому пустого plan недостаточно для проверки содержимого. Порядок запуска и ограничения описаны в [инструкции stack](./infra/environment/openbao/stacks/base/README.md); update/delete, import и обнаружение произвольного изменения содержимого ещё не проверены.

## Разделение ответственности

| Слой | Что конфигурируем | Где хранится и чем применяется |
| --- | --- | --- |
| Запуск инфраструктуры | Образы и версии, контейнеры, сети, порты, volumes, healthchecks, ограничения ресурсов | [Compose](./infra/compose/) и корневой [compose.yaml](./compose.yaml), команды Docker Compose |
| Упаковка и подготовка сервисов | Dockerfile, установка, bootstrap, миграции | [infra/services/](./infra/services/); скрипты и образы обеспечивают запуск и подготовку сервиса |
| Настройки серверов | Listener, URL, TLS, storage, logging, маршруты прокси, подключение БД | Нативные файлы в `infra/environment/<component>/`; LiteLLM, OpenBao, Vault и шаблон step-ca уже перенесены, остальные текущие пути приведены ниже |
| Объекты внутри сервисов | Приложения, группы, политики, проекты, роли, интеграции и другие ресурсы API | В каталоге того же компонента; OpenTofu при наличии подходящего провайдера либо нативный API/CLI |
| Определения автоматизации | Dagu DAG, Windmill scripts/flows, расписания и параметры заданий | Целевые `infra/environment/dagu/workflows/` и `infra/environment/windmill/`, нативные форматы соответствующего движка |
| Конфигурация агентов | Профили, модели, инструменты, параметры запуска и подключаемые промпты | Целевой `infra/environment/agents/`; обязанности ролей и критерии их работы — в целевом `methodology/` по [структуре проекта](./AGENTS.md#структура-проекта) |
| Исполнение и интеграции | Исполнители, адаптеры API/CLI, вспомогательный код применения | Целевой `infra/automation/`; исполнительные образы агентов, CI и инструментов — `infra/runtimes/` по [STRUCTURE.md](./infra/STRUCTURE.md) |
| Локальные секреты | Исходные `.env`, токены, приватные ключи и файлы credentials | Целевое размещение — `secrets/<component>/` вне Git; безопасные шаблоны остаются в [infra/](./infra/). Текущие пути сохраняются до отдельной миграции |
| Файловые журналы | Access/error logs и другие диагностические журналы | Целевое размещение — `logs/<component>/` с правилами ротации; stdout/stderr контейнеров требует отдельного механизма сбора |
| Постоянное состояние | Базы данных, Raft OpenBao, state, планы и сохраняемые результаты | [data/](./data/); [отдельный PostgreSQL для state](./infra/services/opentofu-state/README.md) запущен и `healthy`, state OpenBao перенесён в схему `openbao_base` |

Один управляемый объект имеет один источник желаемой конфигурации и один механизм применения. Контейнерами и сетями текущего стенда управляет Compose; Docker provider параллельно их не обслуживает. Если модель LiteLLM или приложение Authentik передано под OpenTofu, тот же объект не создаём дополнительно из YAML, другого state или административного MCP. Для каждого объекта выбираем OpenTofu, нативный конфиг либо другой механизм синхронизации.

Изменения через UI/API считаем расхождениями с Git. Экстренную правку после проверки либо переносим в Git, либо отменяем контролируемым применением; автоматическое обнаружение расхождений зависит от выбранного инструмента. Аналогично правки Git-managed Dagu workflows в UI должны вернуться в Git или быть явно отменены. Встроенный [Dagu Git Sync](https://docs.dagu.sh/server-admin/git-sync) может сохранять локальные изменения или выявлять конфликты: его pull не считаем безусловным восстановлением Git-версии. Конфликт требует разрешения; режим с запрещёнными UI/API-правками выбираем отдельно.

Репозиторий Infra владеет общей платформой и выделением ресурсов продуктам, например namespace `fatemystery` в OpenBao при поддержке выбранной версией сервера. Настройки самого приложения Fatemystery остаются в репозитории продукта. Обязанности роли и регламенты храним в методологии, а профиль агента ссылается на них и задаёт конкретные параметры запуска без копирования правил.

Принятая корневая структура и границы миграции описаны в [STRUCTURE.md](./infra/STRUCTURE.md). Первоначальные `.env` пользователь создаёт вручную из сохранённых в независимом Bitwarden базовых секретов. Исполнители читают локальные входные файлы; интеграция с Bitwarden CLI или Secrets Manager не требуется. Будущий bootstrap генерирует недостающие рабочие credentials при первом создании и сохраняет их для повторного использования; новые значения при каждом запуске не выпускаются, ротация выполняется явно. Разделение `secrets/` и [data/](./data/) задаёт назначение файлов: state и данные OpenBao также могут содержать конфиденциальные значения.

Корневые `secrets/` и `logs/` исключены из Git. PostgreSQL использует локальный `secrets/opentofu-state/.env`. Пользователь вручную заполняет `POSTGRES_PASSWORD`. Переезд существующих файлов других компонентов выполняется отдельно, с сохранением значений, согласованным обновлением всех потребителей и проверками. Их текущие пути остаются действующими.

## Компоненты, для которых уже есть конфигурация

Ниже наличие файлов и проверка запущенного сервиса различаются явно; для namespace и KV mount OpenBao подтверждены создание, чтение параметров и повторный план. Локальные ссылки ведут в текущие каталоги: перенос остальных runtime-конфигов в `infra/environment/<component>/` ещё предстоит выполнять вместе с изменением mounts и проверкой запуска. Текущие ручные процедуры остаются в [инструкции запуска](./infra/README.md); первоначальные аккаунты, токены и подключения этим документом не создаются.

| Компонент | Что можем конфигурировать | Чем | Границы и применение в Infra |
| --- | --- | --- | --- |
| Authentik | Applications; OAuth2/OIDC, SAML и proxy providers; группы, пользователи, policies, bindings, flows/stages и outposts в пределах схемы провайдера | OpenTofu + [`goauthentik/authentik`](https://github.com/goauthentik/terraform-provider-authentik); альтернатива — [blueprints YAML](https://docs.goauthentik.io/customize/blueprints/) | Первый полезный кандидат: группы доступа, приложение Dagu, proxy provider и назначение встроенному outpost. Первый администратор и исходный API token подготавливаются отдельно. Проверить соответствие версий сервера и провайдера; одни объекты не вести одновременно blueprint и OpenTofu |
| Infisical | Проекты, окружения, папки, Machine Identities и поддерживаемые способы auth, группы/права и интеграции; также secret resources | OpenTofu + [`infisical/infisical`](https://github.com/Infisical/terraform-provider-infisical); выдача секретов приложениям — [CLI/Agent/API](./product/AuthAndSecrets.md) | Первый вход, организация и исходный машинный доступ — отдельно. Некоторые функции зависят от [редакции](https://infisical.com/docs/self-hosting/ee). Сначала описывать структуру и доступы; управление значениями секретов допускает их попадание в state. Удалённые самописные bootstrap/renderer и демоданные не возвращаем |
| LiteLLM Proxy | Модели, teams, пользователи, virtual keys, бюджеты в поддерживаемых ресурсах и MCP servers | Официальный [`BerriAI/litellm`](https://docs.litellm.ai/docs/proxy/configuration/terraform); стартовые параметры — [config.yaml](./infra/environment/litellm/config.yaml) и env | Provider существует, но проверять его ресурсы и версию относительно закреплённого образа Proxy. Сейчас реальные модели/MCP не подключены; перед внедрением выбрать владельца моделей в БД. Master key, salt и исходные credentials остаются вне Git |
| HashiCorp Vault | Secret engines/mounts, auth backends, policies, roles, identity и audit devices в пределах провайдера | OpenTofu + [`hashicorp/vault`](https://registry.terraform.io/providers/hashicorp/vault/latest/docs); настройки процесса — [vault.hcl](./infra/environment/vault/vault.hcl) | Init/unseal, unseal/recovery keys и первый административный доступ — отдельно. Функции Enterprise, включая namespaces, требуют соответствующей редакции. Секреты и генерируемые credentials могут попадать в state: [программное управление Vault](https://developer.hashicorp.com/vault/docs/configuration/programmatic-management) |
| OpenBao | Mounts, auth methods, policies, roles, namespaces и другие административные объекты через API в пределах выбранной версии сервера | Нативные `bao` CLI/[HTTP API](https://openbao.org/api-docs/), включая [namespaces](https://openbao.org/docs/concepts/namespaces/); текущий [openbao.hcl](./infra/environment/openbao/openbao.hcl). `hashicorp/vault` `5.13.0` с OpenTofu `1.13.9` и OpenBao `2.7.3`: проверены создание и чтение `vault_namespace.infra` и `vault_mount.infra_kv` (KV v2 `kv` внутри `infra`), создание `vault_kv_secret_v2.litellm_master_key` и совпадение его значения через API; повторный plan с refresh всех трёх ресурсов пуст | Есть [официальный fork провайдера](https://github.com/openbao/terraform-provider-vault), но опубликованный адрес и пригодный релиз в этой проверке не подтверждены. Адрес провайдера не выдумываем. Read закреплённого провайдера не обновляет `data_json`: содержимое проверяется отдельным API-сравнением. Остальные ресурсы, update/delete, import и обнаружение произвольного изменения содержимого не проверены. Init/unseal остаются отдельно |
| Windmill | Scripts, flows, apps, resources, variables; опционально settings, schedules, users, groups и triggers, поддерживаемые выбранной версией CLI | [Windmill CLI sync](https://www.windmill.dev/docs/advanced/cli/sync) и API; целевое размещение скриптов/flows — `infra/environment/windmill/` | Официальный OpenTofu/Terraform provider не подтверждён. Используем нативный IaC-механизм. Сервер, БД и worker остаются в [Compose](./infra/compose/services/windmill.yaml). Встроенный [Git sync](https://www.windmill.dev/docs/advanced/git_sync) имеет ограничения по редакции/числу пользователей; не считать его обязательным для CLI sync |
| Dagu | Настройки сервера, DAG, расписания и параметры заданий | Текущий [config.yaml](./infra/dagu/config.yaml), env и [YAML workflows](https://docs.dagu.sh/writing-workflows/); административные операции — поддерживаемые CLI/API | OpenTofu provider в этой проверке не подтверждён. Цель: конфиг в `infra/environment/dagu/`, определения DAG — только в его `workflows/`, без дублирования в автоматизации. Браузерный допуск настраивается на стороне Authentik; синхронизация не включает явный ручной запуск DAG, но изменение расписаний может активировать последующие задания |
| step-ca | Конфиг CA, provisioners, templates/policies выдачи и параметры сертификатов | Нативные JSON и `step` CLI: [конфигурация](https://smallstep.com/docs/step-ca/configuration/), [шаблон серверного сертификата](./infra/environment/step-ca/templates/server.tpl), существующие [PKI-контейнеры и скрипты](./infra/services/step-ca/README.md) | Выпуск, renewal, reload nginx и хранение ключей сохраняют текущий жизненный цикл. [`smallstep/step-ca-pro`](https://github.com/smallstep/terraform-provider-step-ca-pro) относится к коммерческому продукту и не является решением для нашего OSS step-ca. Доверие CA в Windows устанавливает пользователь |
| nginx | Domains/routes, upstreams, TLS, заголовки, forward auth и параметры прокси | Нативные [nginx-конфиги](./infra/nginx/), `nginx -t` и reload | OpenTofu здесь не добавляет нужного API-слоя; файл конфигурации уже является IaC. Изменения должны проходить проверку синтаксиса и применяться reload. Домены в Windows `hosts` пользователь задаёт вручную |
| Контейнеры, сети и вспомогательные БД | Версии, env/mounts, readiness, storage и ограничения ресурсов | Текущий Docker Compose. Альтернативный механизм — [`kreuzwerker/docker`](https://github.com/kreuzwerker/terraform-provider-docker) | Для текущих контейнеров владельцем остаётся Compose. Docker provider требует доступа к Docker API; для управления объектами сервисов такой доступ не нужен. Объекты БД внутри PostgreSQL — отдельная будущая задача, без изменения существующих БД через IaC сейчас |
| MCP для Authentik, Infisical, OpenBao и Vault | Транспорт, версии контейнеров, endpoints/env; identities и разрешения в родительском сервисе | Compose своего приложения, профиль `mcp`; [инструкции MCP](./infra/STRUCTURE.md#сервисы). Права — через соответствующий provider или нативный API | MCP — интерфейс вызова инструментов, а не замена декларативному state и plan. Наличие MCP не означает, что все вызовы имеют Terraform-ресурсы. Исходный доступ и конфигурация клиентов пока настраиваются вручную |

## Кандидаты из каталога стека

Следующий список описывает возможности будущего внедрения. Эти компоненты пока не имеют сервисных Compose-модулей в нашем стенде. Альтернативы из [Stack.md](./product/Stack.md) не означают обязательную совместную установку; список WebUI и его исключения — в [Services.md](./product/Services.md).

| Компонент | Что можем конфигурировать | Чем и с какими ограничениями |
| --- | --- | --- |
| Forgejo + Actions | Организации, репозитории, команды, участников, защиту веток, webhooks, Actions variables/secrets | Community provider [`svalabs/forgejo`](https://github.com/svalabs/terraform-provider-forgejo), заявляющий поддержку OpenTofu. Сервер — [app.ini](https://forgejo.org/docs/latest/admin/config-cheat-sheet/), pipelines — Actions YAML. Удаление/пересоздание репозитория требует отдельного внимания к плану и защите данных |
| Grafana | Dashboards, folders, data sources, alerts, contact points, notification policies, teams и права | Официальный [`grafana/grafana`](https://grafana.com/docs/grafana/latest/as-code/terraform/), в пределах ресурсов и редакции. Хороший кандидат для OpenTofu; один dashboard/data source не вести одновременно provider и file provisioning |
| Prometheus, Loki, Tempo, Alloy | Scrape targets, relabeling, rules, приём/доставку телеметрии, retention и storage | Нативные конфиги: [Prometheus YAML](https://prometheus.io/docs/prometheus/latest/configuration/configuration/), [Loki YAML](https://grafana.com/docs/loki/latest/configure/), [Tempo YAML](https://grafana.com/docs/tempo/latest/configuration/), [синтаксис Alloy](https://grafana.com/docs/alloy/latest/configure/). У Alloy собственный формат, не YAML; отдельный provider для этих файлов не требуется |
| Garage | Конфиг узлов, storage/S3/admin endpoints; buckets, access keys и grants | [garage.toml](https://garagehq.deuxfleurs.fr/documentation/reference-manual/configuration/) + [CLI/Admin API](https://garagehq.deuxfleurs.fr/documentation/reference-manual/admin-api/). Community [`arsolitt/garagehq`](https://registry.terraform.io/providers/Arsolitt/garagehq/latest/docs) — кандидат, требующий Garage v2.x/Admin API v2; покрытие ресурсов и работу с OpenTofu проверить отдельно |
| Langfuse | Конфиг сервера; проекты, project keys, memberships, LLM connections в пределах provider | [Compose/env/headless initialization](https://langfuse.com/self-hosting/deployment/docker-compose), SDK/API; [`langfuse/langfuse`](https://github.com/langfuse/terraform-provider-langfuse) помечен Beta и community-maintained. Создание организаций и organization API keys через Instance Management API требует self-hosted Enterprise. Промпты, датасеты и оценки не приписываем этому provider |
| Arize Phoenix | Параметры сервера/БД/auth; prompts, datasets и experiments | [Env-конфигурация](https://arize.com/docs/phoenix/self-hosting/deploying-phoenix), [Phoenix client](https://github.com/Arize-ai/phoenix/tree/main/packages/phoenix-client) и API. Подходящий provider в этой проверке не подтверждён; контент и эксперименты управляются нативными средствами |
| Unleash | Projects, environments, users, roles, API tokens и другие поддерживаемые административные объекты | Официальный [`unleash/unleash`](https://docs.getunleash.io/integrate/terraform); часть ресурсов зависит от редакции. Feature flags этот provider намеренно не управляет: флаги и стратегии — UI/Admin API либо отдельно проверенный механизм |
| Semaphore UI | Projects, repositories, inventories, environments, keys, schedules и templates | [`semaphoreui/semaphore`](https://github.com/semaphoreui/terraform-provider-semaphore) — кандидат: официальный репозиторий отмечает best-effort поддержку без активного сопровождения. Возможность [запускать OpenTofu в Semaphore](https://semaphoreui.com/docs/user-guide/apps/terraform) — отдельная функция, не доказательство качества provider |
| Renovate | Платформу, autodiscovery, правила обновлений, presets и расписания | [Глобальный config/env/CLI](https://docs.renovatebot.com/config-overview/) и [repository JSON/JSON5](https://docs.renovatebot.com/configuration-options/). Global-only параметры нельзя перенести в repository config; секреты подключения передаются отдельно |
| Homepage | Ссылки, разделы, widgets и отображение сервисов | Нативные [YAML-конфиги](https://gethomepage.dev/configs/); credentials виджетов — отдельно от коммитируемой конфигурации |
| ntfy | Параметры сервера, пользователи, ACL, tokens и уведомления | [server.yml/env/CLI](https://docs.ntfy.sh/config/), включая поддерживаемые выбранной версией декларативные auth-настройки. Публикация уведомления — операция workflow, а не ресурс OpenTofu |
| Portainer CE | Stacks и настройки через API | [Git/Compose stack deployment](https://docs.portainer.io/user/docker/stacks/add) и [REST API](https://docs.portainer.io/api/access). Provider в этой проверке не подтверждён. Перед передачей deployment в Portainer явно сменить владельца контейнеров, чтобы он не конкурировал с текущим Compose |
| Verdaccio, zot | Storage, upstreams, доступ/auth, plugins/extensions, retention | Нативные [Verdaccio config.yaml](https://www.verdaccio.org/docs/configuration/) и [zot JSON](https://zotregistry.dev/latest/admin-guide/admin-configuration/). Публикация пакетов и образов выполняется npm/OCI-инструментами; содержимое registry не переносим в state |
| Kopia, Restic, pgBackRest | Backup repositories, policies, exclusions, retention, подключения и расписания | Нативные [Kopia policies/CLI](https://kopia.io/docs/getting-started/), [Restic CLI](https://restic.readthedocs.io/en/stable/040_backup.html), [pgBackRest config/CLI](https://pgbackrest.org/configuration.html). Backup, restore и проверка резервной копии — отдельные задания автоматизации |
| Promptfoo | Prompts, providers, test cases и assertions | [promptfooconfig.yaml + CLI](https://www.promptfoo.dev/docs/configuration/reference/). Датасеты, сценарии оценок и результаты относятся к тестированию, а не к административным ресурсам OpenTofu |
| markdownlint, Vale, lychee, Trivy, Gitleaks, OPA/Conftest, ZAP, JSON Schema/CUE | Правила текста и ссылок, схемы, security/policy checks и сценарии сканирования | Нативные versioned configs/rules и CLI-задания из [стека качества](./product/Stack.md#7-контроль-качества-тестирование-и-политики); запуск — в Docker/CI/workflows. Отдельный Terraform provider не нужен |
| Uptime Kuma | Параметры сервера; в перспективе — monitors и notifications | Подтверждён базовый путь через [env](https://github.com/louislam/uptime-kuma/wiki/Environment-Variables). Автосоздание monitors требует отдельной проверки community tooling/internal API и версии; стабильного декларативного покрытия здесь не обещаем |
| Kandev | Параметры развёртывания и поддерживаемые настройки агентных интеграций | [Документация Docker](https://kandev.ai/docs/docker), конфиги/API выбранной версии. Точное покрытие административной автоматизации и provider пока не подтверждены |
| StrictDoc, SpecForge, SpecWeave, ReqSeq, QMD, GSD | Проектные настройки, документы/требования, индексы и сценарии работы | Нативные файлы и CLI соответствующего [инструмента](./product/Stack.md). Документы и правила ролей остаются в проектных материалах/методологии; профили запуска и подключаемые промпты агентов относятся к `infra/environment/agents/`. Provider и его ресурсы без отдельной проверки не предполагаем |
| SOPS + age | Шифрование файлов конфигурации, правила выбора ключей и получателей | Нативные [SOPS](https://github.com/getsops/sops) и [age](https://github.com/FiloSottile/age), CLI в Docker. Это отдельная альтернатива/дополнение secret manager; не замена учёту секретов в OpenTofu state и планах |

Настройки Windows, Hyper-V, `hosts`, системного DNS, firewall и доверия сертификатам хоста в эту автоматизацию не включаем. Собственный DNS-сервис не разворачиваем. Jira, Tailscale, AdGuard Home и Playwright исключены из текущего списка знакомства по [Services.md](./product/Services.md#границы-списка); обзорное упоминание в стеке не возвращает их в план установки. Остальные сетевые альтернативы также не внедряются без отдельной задачи.

## Организация кода и состояния

Целевая структура описания среды и состояния:

```text
infra/environment/
  README.md
  authentik/
    tofu/                    # один root module
  openbao/
    openbao.hcl
    stacks/
      <stack>/               # независимый root module
    policies/
  vault/
    vault.hcl
  step-ca/
    templates/
      server.tpl
  litellm/
    config.yaml
    tofu/
  dagu/
    config.yaml
    workflows/
  windmill/
    scripts/
    flows/
  agents/
    profiles/
    prompts/
  modules/
    <reusable-module>/

data/iac/
  <service>/
    <stack>/
      terraform.tfstate
      plans/
      runtime/
```

Правила размещения закреплены в [infra/environment/README.md](./infra/environment/README.md). Конфиги LiteLLM, OpenBao, Vault и шаблон серверного сертификата step-ca уже находятся в этом каталоге и подключаются обоими вариантами Compose только для чтения. Остальное дерево показывает целевую организацию: `.tf`-конфигурации, перенос настроек nginx, Dagu и workflows появляются при внедрении соответствующего компонента. Отдельный каталог `infra/iac/` больше не используем; упаковка сервисов остаётся в [infra/services/](./infra/services/), определения Dagu/Windmill не дублируются в `infra/automation/`.

Для OpenTofu явно выбираем рабочий каталог — root module. Это может быть `infra/environment/<component>/tofu/` или несколько независимых `infra/environment/<component>/stacks/<stack>/`. Все `.tf` в одном таком каталоге образуют одну конфигурацию; файлы в подпапках автоматически в неё не включаются. Переиспользуемый модуль из `infra/environment/modules/` подключаем явным вызовом `module`: [файлы и модули OpenTofu](https://opentofu.org/docs/language/files/).

Каждый независимый root имеет собственный state и явные границы ресурсов; OpenBao и Vault также разделяются. Названия stacks вроде `base`, `infra` или `fatemystery` допустимы после определения изолированных наборов ресурсов, прав и зависимостей: название каталога само по себе не создаёт изоляцию в сервисе. Один объект API нельзя вести в двух state. Общие модули выделяем при появлении повторяющихся настроек. В Git сохраняем конфигурации, несекретные параметры и `.terraform.lock.hcl`; требования к версиям задаём явно.

Для одиночного локального прототипа достаточно local backend с явно заданным путём в подключённый [data/](./data/), например `data/iac/authentik/base/terraform.tfstate` на стороне репозитория. В контейнере backend должен ссылаться на соответствующий mount. Путь state по умолчанию оставлять рядом с исходниками нельзя. При нескольких исполнителях понадобятся общий backend с проверенной блокировкой и сериализация apply одного state; перенос state оформляется отдельной миграцией. S3-совместимость Garage сама по себе не доказывает пригодность backend и его locking: [local backend](https://opentofu.org/docs/language/settings/backends/local/).

Для backend state запущен [PostgreSQL в отдельном Docker-контейнере](./infra/services/opentofu-state/README.md). Используется закреплённый образ `18.7-trixie`. Данные находятся в `data/opentofu-state/postgres/`, доступ к БД идёт через внутреннюю сеть `infra_opentofu-state` без порта на хост. Первоначальный `POSTGRES_PASSWORD` пользователь вручную заполняет в [secrets/opentofu-state/.env](./secrets/opentofu-state/.env), опираясь на независимую копию в Bitwarden. БД `opentofu` доступна по паролю через Docker TCP, контейнер `healthy`. State OpenBao находится в схеме `openbao_base`. Команды и условия запуска описаны в [инструкции stack](./infra/environment/openbao/stacks/base/README.md).

State и сохранённые планы считаем секретными. `sensitive` скрывает значения в обычном выводе, но не делает state зашифрованным. По явному решению пользователя от 22 ноября 2026 года state OpenBao в PostgreSQL и локальные планы в `data/iac/openbao/base/` хранятся без шифрования, включая секретные значения. Настройка шифрования не блокирует работу; новые токены, KV и другие объекты этим решением не добавляются и не применяются автоматически.

Для целевой системы планируем [шифрование state и plan](https://opentofu.org/docs/language/state/encryption/), резервирование и независимое хранение ключа восстановления по [целевой архитектуре](./product/InfrastructureAutomation.md). Исходные API credentials передаём через поддерживаемые провайдером env/secret files; не записываем их в `.tf`, коммитируемые `.tfvars` или backend-конфиг. Неизбежность сохранения конкретных значений проверяем по схеме провайдера: [секретные данные в state](https://opentofu.org/docs/language/state/sensitive-data/), [backend credentials](https://opentofu.org/docs/language/settings/backends/configuration/).

Ключ доступа к secret manager и ключ расшифровки его IaC-state должны быть доступны при восстановлении без уже работающего управляемого сервиса. Это устраняет цикл «чтобы поднять хранилище, сначала прочитать секрет из него же». Текущий [gitignore](./.gitignore) уже исключает содержимое [data/](./data/); при реализации launcher нужно гарантировать, что state, планы, crash logs и служебные файлы действительно пишутся туда.

## Контролируемое применение конфигураций

Configuration Reconciler — наш будущий слой применения, который ещё не реализован. Он должен связывать компонент и конкретную единицу применения с её входными файлами, зависимостями, рабочим каталогом, инструментом и явными аргументами команды. Единица применения может быть root module OpenTofu, конфиг nginx или набор определений Dagu. Выбирать действие только по расширению нельзя: YAML может быть Compose, Dagu, LiteLLM или другим форматом.

После изменения Git механизм определяет затронутые единицы и зависимые проверки, затем выполняет контролируемый цикл:

1. Проверить конфиги нативным валидатором и убедиться в готовности зависимых сервисов и доступов.
2. Подготовить план или поддерживаемый инструментом diff. Если инструмента предварительного просмотра нет, явно показать это ограничение и ожидаемые операции для review.
3. Перед применением дать человеку проверить существенные изменения и зафиксировать применяемую версию конфигурации; для OpenTofu применять сохранённый план.
4. Применить изменения в порядке зависимостей, сериализуя операции одного state. Нативные конфиги при необходимости требуют reload/restart; копирование файла само по себе не гарантирует применения.
5. Проверить фактическое поведение и отсутствие ожидаемых расхождений. Ошибка останавливает затронутую цепочку; нельзя продолжать зависимые изменения как после успешного шага. Результат и причина ошибки сохраняются в [data/](./data/).

Для Dagu синхронизируем определения в настроенный рабочий каталог без явного запуска DAG при синхронизации; изменение определений с расписаниями может активировать последующие задания и входит в review применения. Сейчас workflows находятся в [data/dagu/](./data/dagu/) согласно [текущей инструкции](./infra/dagu/README.md); после миграции Git-источником станет `infra/environment/dagu/workflows/`, а рабочие копии и история останутся в данных. Для Windmill используем нативный sync с явной областью ресурсов. Compose сохраняет владение контейнерами и применяется собственной единицей через `config` и `up`. Механизм объединяет порядок и контроль, но учитывает разные способы применения и проверки.

## Запуск и цикл изменения OpenTofu

OpenTofu и вспомогательные CLI запускаем в Docker согласно [AGENTS.md](./AGENTS.md). Инструментальный образ описан в [Dockerfile](./infra/runtimes/tools/opentofu/Dockerfile), запуск первого stack — в [compose.tofu.yaml](./infra/compose/compose.tofu.yaml). У OpenTofu начиная с 1.10 прямой запуск прежнего официального Docker-образа не поддерживается: инструментальный образ собираем с копированием бинарника из закреплённого `*-minimal` либо другим официальным способом. Версии базового образа и OpenTofu закрепляем: [инструкция Docker](https://opentofu.org/docs/intro/install/docker/).

Контейнеру нужны конфигурация выбранного stack, отдельный writable mount состояния, доверие локальному CA и доступ к API сервиса в его Docker-сети. Имена Windows `hosts` внутрь контейнера не переносятся; endpoint и сетевые aliases задаются явно. Docker socket для API-провайдеров приложений не требуется. Через `TF_DATA_DIR` выносим служебную `.terraform` в runtime-каталог [data/](./data/) и сохраняем одинаковый путь между init, plan и apply: [переменные OpenTofu](https://opentofu.org/docs/cli/config/environment-variables/).

Рабочий цикл такой; перечисленные команды выполняются внутри подготовленной среды Docker. Конкретные команды первого stack — в [инструкции OpenBao](./infra/environment/openbao/stacks/base/README.md):

1. Запустить сервис через Compose, завершить первоначальную настройку и выдать машинный доступ с нужными правами. Для Vault/OpenBao отдельно подтвердить init и unseal: успешный healthcheck контейнера этого не гарантирует.
2. Закрепить версии OpenTofu, провайдера и сервиса; выполнить `tofu init`, сохранить lock-файл. Проверить код через `tofu fmt -check` и `tofu validate`.
3. Описать существующие объекты и импортировать их при поддержке import выбранным ресурсом. Сначала убедиться, что план не пересоздаёт нужные настройки: [import](https://opentofu.org/docs/language/import/).
4. Выполнить `tofu plan -out=<путь-в-data>`, просмотреть изменения и применить именно сохранённый план командой `tofu apply <путь-в-data>`. Plan и apply должны использовать одну конфигурацию, версии, state и параметры запуска.
5. Проверить реальное поведение сервиса — например вход в Dagu через Authentik, доступ identity только к своему проекту или маршрутизацию модели. Повторный plan должен быть пустым. `validate` проверяет конфигурацию, но не доказывает правильность доступа и интеграции.

API-скрипт через `local-exec` не становится полноценным provider: чтение текущего состояния, обновление, удаление и import придётся реализовать самостоятельно. Поэтому при отсутствии подходящего провайдера используем нативный конфиг или явно описанный идемпотентный API/CLI-сценарий с собственной проверкой результата.

## Порядок дальнейшего внедрения

Этот порядок относится к целевой системе. Быстрая локальная проверка OpenBao выполняется отдельно, с описанным выше упрощением хранения state и планов.

1. По компонентам определить владельцев объектов, единицы применения и зависимости. Подготовить Docker-среду OpenTofu в `infra/runtimes/`, размещение state/plan в [data/](./data/), шифрование и процедуру восстановления. Выбрать совместимые версии по одному сервису.
2. Начать с Authentik: перенести под код группы доступа, application/proxy provider Dagu, policies и назначение outpost. Импортировать уже созданные объекты и проверить браузерный вход существующими [проверками доступа](./infra/tests/e2e/access/README.md).
3. Описать структуру и машинные доступы Infisical; передачу значений секретов приложениям оставить отдельной интеграцией. Затем попробовать поддерживаемые ресурсы LiteLLM, определив владельца моделей и ключей.
4. После выбора хранилища секретов добавить конфигурацию Vault или OpenBao, независимо от init/unseal. Не включать оба в обязательную зависимость платформы только потому, что они есть для сравнения.
5. По мере внедрения Forgejo/Grafana и других сервисов добавлять их каталоги компонентов и stacks. Нативные конфиги, Dagu/Windmill workflows и профили агентов размещать в соответствующих каталогах `infra/environment/`, меняя mounts и проверяя поведение при каждом переносе.
6. Реализовать Configuration Reconciler поверх проверенных способов применения. Запуск через Dagu или Semaphore может обслуживать тот же цикл, без второго владельца ресурсов или состояния и без запуска заданий при синхронизации их определений.
