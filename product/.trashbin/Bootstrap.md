---
status: deprecated
---

> **Устаревший документ.** Описаны старый CLI/bootstrap, статические конфигурации infra/environment/ и прежние стеки, включая отметки выполненной реализации. Новый bootstrap строится заново из деклараций, генерации, явных операций и callbacks; перенос dev-state не требуется. Не использовать как источник требований к новой реализации.
>
> Актуальные источники: [Архитектура конфигурации сервисов](./Архитектура%20конфигурации%20сервисов.md), [ROADMAP](./ROADMAP.md).

# Процесс запуска инфраструктуры

Для запуска нужны Docker Compose и начальные секреты из Bitwarden. Отметка `[x]` означает, что действие реализовано в `infra bootstrap`. Прикладные БД и workers запускаем вместе с их сервисом. MCP-серверы OpenBao, Authentik, Infisical и Vault подключаем по необходимости после настройки доступа к их API. [Каталог сервисов](./Services.md) · [План внедрения](../Implementation.md)

## 1. OpenTofu

### [x] Инициализируем PostgreSQL для state (существующую базу используем повторно)

### [x] Проверяем подключение к базе данных

После запуска PostgreSQL подключаемся к базе с указанным паролем. Она будет хранить зашифрованный state стеков OpenTofu. [Реализация bootstrap](../infra/automation/bootstrap/src/index.ts)

## 2. OpenBao

### [x] Инициализируем vault (существующий vault используем повторно)

### [x] Выполняем unseal, если vault запечатан

### [x] Инициализируем структуру хранилища через OpenTofu

Базовый стек создаёт namespace `infra` и хранилище KV v2. Следующим планом согласуем PKI mount, роль nginx и право на подпись CSR для имён из `infra/hosts.example`. На подготовленном стенде команда `infra bootstrap pki` применяет настройки PKI и проверяет сертификаты. [Базовый стек](../infra/environment/openbao/stacks/base/) · [Стек PKI](../infra/environment/openbao/stacks/pki/)

### [x] Выпускаем или восстанавливаем корневой сертификат

```mermaid
flowchart TD
    bao{"В OpenBao есть корневой CA?"}
    bao -->|Нет| diskOnly{"На диске есть файл восстановления?"}
    bao -->|Да| diskAlso{"На диске есть файл восстановления?"}
    diskOnly -->|Нет| create["Создать корневую пару и атомарно сохранить файл на диск"]
    diskOnly -->|Да| activate
    create --> activate["Проверить пару, импортировать в OpenBao и сделать корень активным"]
    diskAlso -->|Нет| use["Использовать активный корень OpenBao"]
    diskAlso -->|Да| same{"Отпечатки сертификатов совпадают?"}
    same -->|Да| remind["Напомнить сохранить резервную копию и удалить локальный файл"]
    remind --> use
    same -->|Нет| confirm{"Сделать корень с диска активным в OpenBao? [Y/n]"}
    confirm -->|Y или Enter| activate
    confirm -->|n| use
    activate --> use
```

После unseal сравниваем SHA-256 сертификатов в DER-представлении. При расхождении показываем оба отпечатка с пометками «OpenBao» и «диск». При отказе от замены обе копии сохраняются. После импорта сверяем отпечаток активного корня с файлом. Ошибка доступа к PKI или повреждённый файл останавливают шаг.

При пустом PKI и отсутствии файла восстановления `infra bootstrap` или `infra bootstrap pki` запрашивает парольную фразу и создаёт самоподписанный корень ECDSA P-384 на 3650 дней. В `secrets/pki/root-ca-recovery.pem` записываются сертификат и зашифрованный ключ PKCS#8. После записи bootstrap импортирует пару в OpenBao. Сохраните файл и парольную фразу в защищённом месте, проверьте копию и удалите локальный файл. При следующих запусках достаточно активного корня в OpenBao.

Bootstrap публикует активный корень в `data/pki/trust/root_ca.crt` (PEM для контейнеров) и `data/pki/trust/root_ca.cer` (DER для Windows). Рядом сохраняются `root_ca.sha256` и `ca-bundle.crt`. При переходе со step-ca эти файлы обновляются из OpenBao. [Реализация](../infra/environment/openbao/src/pki/bootstrapPkiCertificates.ts)

### [x] Выпускаем и обновляем сертификаты для сервисов по списку

Для HTTPS через Nginx выпускаем один серверный сертификат со всеми DNS-именами из `infra/hosts.example`. OpenSSL в одноразовом локальном Docker-контейнере без сети генерирует ключ ECDSA P-256 и запрос на подпись (CSR). OpenBao PKI подписывает CSR активным корневым CA через `pki/sign/nginx` в namespace `infra`. Bootstrap проверяет подпись, ключ, точный список DNS SAN и срок, затем атомарно публикует пару в защищённом `data/pki/tls/nginx.pem`. Nginx читает этот каталог через монтирование только для чтения. [Список имён](../infra/hosts.example) · [Публикация](../infra/environment/openbao/src/pki/nginx/publishCertificate.ts)

Сертификат действует 30 дней. При запуске `infra bootstrap` или `infra bootstrap pki` выпускаем новую пару, если текущая отсутствует, недействительна, подписана другим CA, содержит другой набор имён или до окончания срока меньше 10 дней. Работающий Nginx отслеживает маркер `generation`, проверяет конфигурацию и перезагружает её после публикации. [Перезагрузка Nginx](../infra/environment/nginx/start.sh)

## 3. Nginx

### [x] Добавляем домены сервисов в `hosts` и устанавливаем доверие к корневому CA

Пользователь вручную добавляет нужные имена на рабочей машине и устанавливает публичный корневой сертификат в доверенные. [Список доменов](../infra/hosts.example)

### [x] Открываем HTTPS-адреса для сервисов по списку

После публикации сертификатов полный `infra bootstrap` запускает проверку TLS и Nginx через Docker Compose, затем ждёт готовности Nginx. Адреса из `infra/hosts.example` обслуживаются на `127.0.0.1:443`. Nginx проксирует запросы к уже запущенным приложениям и возвращает `503` для запланированных адресов. `infra bootstrap pki` выполняет только шаги PKI. [Список доменов](../infra/hosts.example) · [Конфигурация маршрутов](../infra/environment/nginx/conf.d/services.conf)

## 4. Authentik

### [x] Автоматически инициализируем Authentik и первого администратора

При чистой установке генерируем пароль администратора `akadmin` и API-токен, сохраняем их вместе с секретами PostgreSQL и Authentik в `kv/authentik` пространства имён `infra` в OpenBao и запускаем PostgreSQL, сервер и worker Authentik. Передаём worker `AUTHENTIK_BOOTSTRAP_EMAIL`, `AUTHENTIK_BOOTSTRAP_PASSWORD` и `AUTHENTIK_BOOTSTRAP_TOKEN`. Адрес по умолчанию — `akadmin@authentik.lan`. Для первой установки его можно задать через `AUTHENTIK_BOOTSTRAP_EMAIL`. При повторном запуске используем существующую базу и секреты без их перезаписи. Проверяем, что API принимает токен активного администратора. При ошибке останавливаем шаг. [Реализация](../infra/automation/bootstrap/src/startAuthentik.ts) · [Автоматическая установка](https://docs.goauthentik.io/install-config/automated-install/)

### [x] Инициализируем настройки Authentik через OpenTofu

После запуска Authentik `infra bootstrap` строит план стека доступа к Dagu и применяет изменения после подтверждения. Стек управляет приложением Dagu, proxy provider, привязкой к группе `authentik Admins` и подключением provider к встроенному outpost. При чистой установке bootstrap заполняет публичный адрес outpost через API Authentik с токеном из OpenBao. [Стек Dagu](../infra/environment/authentik/stacks/dagu/)

## 5. Dagu

### [x] Bootstrap Dagu

После настройки доступа через Authentik `infra bootstrap` подготавливает `data/dagu` для состояния и `logs/dagu` для файловых журналов, запускает сервер и планировщик через Docker Compose и ждёт успешной проверки `/api/v1/health`. При повторном запуске Dagu использует те же каталоги. Настройки, общие параметры и определения workflows читаются напрямую из `infra/environment/dagu/`. Генерация демонстрационных workflows отключена. [Конфигурация](../infra/environment/dagu/config.yaml)

### [x] Отключение встроенной авторизации и добавление внешней авторизации через Authentik

Nginx проверяет доступ к панели и API Dagu через встроенный outpost Authentik. Войти могут участники группы `authentik Admins`. Dagu использует `DAGU_AUTH_MODE=none` и доступен Nginx по закрытой сети Docker. [Маршрут Nginx](../infra/environment/nginx/conf.d/services.conf) · [Compose](../infra/compose/services/dagu.yaml)

## 6. LiteLLM

### [x] Подготавливаем директории и конфигурацию LiteLLM

Bootstrap создаёт каталог `data/litellm/postgres` для PostgreSQL. Docker монтирует отдельный постоянный том `litellm-auth` в `/auth` контейнера LiteLLM. LiteLLM читает конфигурацию из `infra/environment/litellm/`. Docker собирает и ротирует журналы контейнеров. [Конфигурация](../infra/environment/litellm/config.yaml) · [Compose](../infra/compose/services/litellm.yaml)

### [x] Инициализируем секреты LiteLLM в OpenBao

Bootstrap берёт секреты LiteLLM из OpenBao. Пароль PostgreSQL, salt key, данные аварийного входа и секрет OIDC хранятся в `infra/kv/litellm/runtime`, master key — в `infra/kv/litellm/master-key`. Для пустой базы bootstrap создаёт недостающие записи. Для базы с данными требуются её действующие секреты в OpenBao. [Реализация](../infra/services/litellm/automation/src/lib/credentials.ts)

### [x] Запускаем PostgreSQL и LiteLLM

Полный `infra bootstrap` применяет стек OIDC после подтверждения плана, запускает PostgreSQL и LiteLLM через Docker Compose и ждёт успешных проверок `pg_isready` и `/health/readiness` с ответом `db: connected`. [Реализация](../infra/automation/bootstrap/src/startLiteLlm.ts)

После применения стека шлюза `infra bootstrap` и `infra bootstrap litellm` проверяют ответ `status: healthy` и `db: connected` на `/health/readiness`. Bootstrap сверяет полный набор deployments и Routing Groups со state OpenTofu, затем пробует каждый источник через `/health?model_id=<id>` с административной авторизацией. Для каждой группы требуется хотя бы один доступный источник. Bootstrap сообщает о недоступных deployments и завершает работу с ошибкой, если у группы нет здорового участника. [Реализация bootstrap](../infra/automation/bootstrap/src/startLiteLlm.ts) · [Проверка deployment в LiteLLM](https://github.com/BerriAI/litellm/blob/v1.111.0/litellm/proxy/health_endpoints/_health_endpoints.py)

### [x] Настраиваем сетевую изоляцию и доступ через Nginx

Адрес `https://litellm.lan` обслуживает Nginx. PostgreSQL доступен только LiteLLM в отдельной внутренней сети. Прокси общается с Nginx по внутренней сети и обращается к провайдерам по отдельной исходящей сети. Порты PostgreSQL и LiteLLM на хосте не опубликованы. Текущий стенд публикует Nginx на loopback. Для отдельной машины исполнителя нужен доступный по доверенной сети HTTPS-вход к виртуальному хосту LiteLLM и доверие к его сертификату. [Compose](../infra/compose/services/litellm.yaml) · [Маршрут Nginx](../infra/environment/nginx/conf.d/services.conf)

### [x] Настраиваем авторизацию через Authentik

OpenTofu создаёт в Authentik конфиденциальный OIDC-клиент для LiteLLM и разрешает вход участникам группы `authentik Admins`. LiteLLM сопоставляет её с ролью `proxy_admin`. Вход в UI использует Authorization Code с PKCE. Для запросов к `/v1/responses` клиент передаёт виртуальный ключ в `Authorization: Bearer`. LiteLLM использует сессию ChatGPT выбранного источника. [Стек Authentik](../infra/environment/authentik/stacks/litellm/)

### [x] Настраиваем управление моделями через OpenTofu

`gateway.auto.tfvars.json` содержит единый каталог. В `sources` задаются провайдер, приоритет и параметры подключения. API-ключ подключается через `credential` из OpenBao, OAuth ChatGPT — через `chatgpt_oauth`. В `models` задаются публичное имя Routing Group, описание и deployments, ссылающиеся на источники. Ключ модели служит upstream ID по умолчанию. В deployment можно указать другой upstream ID, режим, цены за миллион токенов и приоритет. OpenTofu управляет группами и именованными deployments через API LiteLLM. [Конфигурация моделей](../infra/environment/litellm/stacks/gateway/gateway.auto.tfvars.json) · [Ресурсы стека](../infra/environment/litellm/stacks/gateway/models.tf)

В Routing Groups приоритет `1` получает Plus, приоритет `2` — Pro. LiteLLM применяет штатные retry, переход между приоритетами и cooldown. После выхода Plus из cooldown новые сеансы снова начинают с Plus. В **All Models** видны уникальные имена deployments, в **Routing Groups** — состав и приоритеты, в карточке группы **AI Hub → Model Hub** — описание модели. [Routing Groups](https://docs.litellm.ai/docs/routing#routing-groups---per-model-strategies-and-callable-virtual-models) · [Retry и cooldown](https://docs.litellm.ai/docs/router/learn/reliability)

`provider_credentials` задаёт версии секретов `kv/litellm/providers/<имя>` в OpenBao. OpenTofu читает API-ключи для используемых источников и передаёт их LiteLLM через write-only поле. После изменения моделей или списка потребителей `infra bootstrap litellm` применяет стек на действующей установке. [Конфигурация шлюза](../infra/environment/litellm/stacks/gateway/gateway.auto.tfvars.json)

### [x] Настраиваем виртуальные API-ключи

Стек `gateway` управляет всеми виртуальными ключами потребителей. Для каждого ключа указываем версию секрета, доступные публичные Routing Groups и при необходимости `langfuse_project`. LiteLLM отклоняет запросы к именам и ID отдельных deployments. Ключи `paseo`, `paseo-infra`, `paseo-fatemystery` и `paseo-guildmaster` перенесены в единый state с сохранением значений OpenBao. Контрольный запрос с каждым ключом выполнился и появился в статистике LiteLLM. [Конфигурация ключей](../infra/environment/litellm/stacks/gateway/keys.auto.tfvars.json)

Секрет каждого потребителя хранится по пути `kv/litellm/keys/<потребитель>` в namespace `infra` OpenBao. Для нового потребителя `infra bootstrap litellm` создаёт первую версию секрета. При повторном запуске bootstrap использует версию, указанную в `secret_version`. Если эта версия для зарегистрированного ключа недоступна, оператор восстанавливает её в OpenBao. OpenTofu читает значение через ephemeral-ресурс и передаёт его LiteLLM через write-only поле. [Логика bootstrap](../infra/services/litellm/automation/src/lib/virtualKeySecrets.ts) · [Ресурсы OpenTofu](../infra/environment/litellm/stacks/gateway/keys.tf)

Выдача ключа выполняется отдельно от настройки шлюза. Уполномоченный оператор получает из OpenBao указанную версию ключа конкретного потребителя и передаёт по защищённому каналу только этот виртуальный ключ. Административный токен OpenBao и master key LiteLLM используются на стороне инфраструктуры.

Для вывода ключа из эксплуатации оператор удаляет его запись из декларации и применяет согласованный план OpenTofu, который удаляет ресурс в LiteLLM. Защиту `prevent_destroy` снимают на время согласованного удаления и возвращают после применения плана. Удаление секрета из OpenBao согласовывают отдельно.

### Подключение Codex к Responses API

Codex подключается к Routing Groups через HTTPS. Процесс, запускающий Codex, передаёт виртуальный ключ в `LITELLM_API_KEY`, а Codex использует его как Bearer-токен для запросов к `/v1/responses`. Для потока ответов используется HTTP/SSE. Bootstrap публикует в `data/litellm/codex-models.json` только модели с секцией `codex`. Выделенный профиль Codex для Paseo читает этот файл по абсолютному пути, а Paseo получает имена, описания и поддерживаемые уровни reasoning от Codex app-server. [Подключение Codex](https://docs.litellm.ai/docs/proxy/client_setup/codex_cli) · [Каталог Codex для шлюза](https://learn.chatgpt.com/docs/enterprise/roll-out-a-gateway#model-catalog-reference)

```toml
model = "GPT-6-Luna"
model_provider = "litellm"
model_catalog_json = "/absolute/path/to/infra/data/litellm/codex-models.json"

[model_providers.litellm]
name = "LiteLLM"
base_url = "https://litellm.lan/v1"
env_key = "LITELLM_API_KEY"
wire_api = "responses"
supports_websockets = false
```

### Серверная OAuth-авторизация ChatGPT

После подтверждения плана и перед применением OpenTofu bootstrap последовательно проверяет авторизацию источников по их приоритету. Для аккаунта без файла он запускает штатный Device Code Flow LiteLLM в контейнере. Для входа в настройках безопасности аккаунта должен быть разрешён вход по коду устройства. Оператор по ссылке из терминала входит в указанный аккаунт и подтверждает одноразовый код. Bootstrap проверяет, что аккаунт соответствует настроенной подписке и отличается от аккаунтов в других OAuth-файлах. LiteLLM повторно использует сохранённые сессии и при необходимости штатно обновляет access token во время запросов к модели. [Реализация авторизации](../infra/services/litellm/automation/src/lib/chatGptAuthorization.ts) · [Аутентификатор LiteLLM](https://github.com/BerriAI/litellm/blob/v1.111.0/litellm/llms/chatgpt/authenticator.py)

У каждого аккаунта свой постоянный файл `/auth/<account>/auth.json`. Для Plus это `/auth/plus/auth.json`, для Pro — `/auth/pro/auth.json`. Каталоги принадлежат UID LiteLLM и имеют права `0700`, файлы имеют права `0600`. OpenTofu передаёт LiteLLM только путь через `additional_litellm_params`. Токены хранятся в Docker volume, который сохраняется при пересоздании контейнера. Управляемые инфраструктурные секреты остаются в OpenBao. [Compose](../infra/compose/services/litellm.yaml) · [Передача параметров](https://github.com/BerriAI/terraform-provider-litellm/blob/v1.111.0/litellm/resource_model_crud.go#L152-L198)

Если LiteLLM больше не может обновить сессию, `infra bootstrap litellm --reauthorize <account>` запускает вход для выбранного каталога аккаунта. Новая сессия записывается во временный файл в том же томе и заменяет предыдущую после проверки аккаунта. Второй аккаунт, существующие ключи и клиентские сессии при этом сохраняются. [Реализация авторизации](../infra/services/litellm/automation/src/lib/chatGptAuthorization.ts)

Пара Plus и Pro в этой схеме предназначена для аккаунтов одного владельца. Виртуальный ключ даёт доступ к шлюзу и не меняет условия использования подписок. [Условия использования OpenAI](https://openai.com/policies/terms-of-use/)

Codex 0.171.0 передаёт по HTTP/SSE полную историю, включая результаты tool calls. Инкрементальный `previous_response_id` используется при передаче через WebSocket. LiteLLM для ChatGPT выставляет `store: false`, включает SSE и запрашивает `reasoning.encrypted_content`. Если соединение прерывается после начала tool call, LiteLLM возвращает ошибку потока без повторного запуска запроса. [Клиент Codex](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/core/src/client.rs#L2419-L2448) · [Преобразование ChatGPT Responses](https://github.com/BerriAI/litellm/blob/v1.111.0/litellm/llms/chatgpt/responses/transformation.py) · [Обработка потока LiteLLM](https://github.com/BerriAI/litellm/blob/v1.111.0/litellm/router_rust/invoke/streaming.py#L1754-L1847)

Шлюз включает `encrypted_content_affinity`. Продолжение сеанса использует исходный deployment, пока тот доступен. При переключении LiteLLM исключает несовместимые зашифрованные элементы и сохраняет читаемую историю. Сквозное продолжение сеанса между реальными аккаунтами ChatGPT требует отдельной проверки. [Конфигурация шлюза](../infra/environment/litellm/config.yaml) · [Правила обработки зашифрованного контекста](https://github.com/BerriAI/litellm/blob/v1.111.0/litellm/router_utils/pre_call_checks/encrypted_content_affinity_check.py#L581-L713)

### Приёмка каталога и маршрутизации

- Виртуальный ключ Paseo видит разрешённые публичные группы. Каталог Paseo поступает из app-server выделенного профиля и содержит только группы моделей с секцией `codex`. Прямые вызовы участников, UUID и прежнего публичного имени Luna отклоняются. Штатный приоритет LiteLLM задаётся в Routing Group.
- Контрольные запросы к `/v1/responses` подтверждают каждую публичную модель. В журнале по ID запроса сверяют deployment, upstream ID, reasoning и сохранённые тела запроса и ответа.
- При отказе Plus запрос переходит к Pro. После восстановления Plus новые сеансы идут через Plus, а продолжение с зашифрованным содержимым Pro возвращается к доступному исходному deployment.
- В административном интерфейсе видны отдельные имена deployments, приоритеты и описания. Повторный `infra bootstrap litellm` даёт пустой план и сохраняет ID моделей, ключ и OAuth-сессии.

## 7. Kopia

### [ ] Сохраняем согласованные копии PostgreSQL и снимок Raft и проверяем восстановление

К этому шагу в OpenTofu, OpenBao и Authentik уже есть постоянные данные.

## 8. ntfy

### [ ] Создаём тему, куда задания Dagu и мониторы отправят уведомления о сбоях

## 9. Uptime Kuma

### [ ] Добавляем проверки опубликованных HTTPS-адресов и проверяем доставку уведомления в ntfy

## 10. Forgejo

### [ ] Подключаем репозиторий для CI и проектных инструментов и настраиваем вход через Authentik

## 11. Forgejo Actions runner

### [ ] Регистрируем runner в Forgejo и запускаем первую проверку из репозитория

После первого рабочего CI можно подключить Renovate.

Этот запрос используем для проверки трассировки и оценки ответов.

## 12. Prometheus

### [ ] Настраиваем сбор метрик работающих сервисов для дашбордов Grafana

## 13. Loki

### [ ] Подключаем хранилище логов, когда нужен общий поиск по журналам

## 14. Tempo

### [ ] Подключаем хранилище трасс, когда нужно проследить запрос между сервисами

## 15. Grafana Alloy

### [ ] Настраиваем отправку логов в Loki и трасс в Tempo по мере подключения этих хранилищ

## 16. Grafana

### [ ] Подключаем Prometheus и выбранные хранилища, проверяем дашборд на метриках работающего сервиса

## 17. Verdaccio

Локальный npm-реестр собственных пакетов проектов Infra. [Документация](https://verdaccio.org/docs/configuration/)

### [x] Подготавливаем директории, конфигурацию и Docker Compose

Конфигурация реестра находится в `infra/environment/verdaccio/`. Пакеты, ключ реестра и файл `htpasswd` хранятся в `data/verdaccio/`. Compose закрепляет версию и digest официального образа и проверяет готовность через `/-/ping`. [Compose](../infra/compose/services/verdaccio.yaml)

### [x] Настраиваем scopes и права доступа

Verdaccio обслуживает `@infra/*`, `@guildmaster/*` и `@fatemystery/*`. Учётная запись `infra-reader` читает пакеты, `infra-publisher` также публикует и удаляет их. Новые scope добавляем одной записью в `packages` со ссылкой на общую политику `*private`. Штатный поиск в UI и npm API показывает локальные пакеты по правам учётной записи. [Конфигурация](../infra/environment/verdaccio/config.yaml) · [Каталог проектов](./ProjectLifecycle.md)

### [x] Настраиваем секреты и авторизацию

Verdaccio использует встроенный `htpasswd` для входа в UI и выдаёт токены для npm и pnpm. Bootstrap создаёт пароли один раз и повторно использует записи `infra/kv/verdaccio/infra-reader` и `infra/kv/verdaccio/infra-publisher` в OpenBao. В `htpasswd` записываются bcrypt-хеши. Самостоятельная регистрация отключена. [Authentication](https://verdaccio.org/docs/authentication/)

### [x] Настраиваем сетевую изоляцию и HTTPS через Nginx

Адрес `https://verdaccio.lan` обслуживает Nginx с сертификатом Infra. Verdaccio подключён только к внутренней сети Nginx и обслуживает собственное хранилище пакетов. Для проверки TLS клиенты используют доверенный корневой CA Infra. [Маршрут Nginx](../infra/environment/nginx/conf.d/services.conf)

### [x] Подключаем к bootstrap и проверяем работу

`infra bootstrap verdaccio` и общий `infra bootstrap` подготавливают данные и учётные записи, запускают Verdaccio и проверяют UI и API по HTTPS. Отдельный запуск использует работающий OpenBao, токен из `OPENBAO_ROOT_TOKEN` или `VAULT_TOKEN` и выпущенный сертификат Infra. [Реализация](../infra/automation/bootstrap/src/startVerdaccio.ts)

Для работы с приватными пакетами используем штатные `npm publish`, `npm install`, `npm unpublish` и соответствующие команды pnpm. [npm unpublish](https://docs.npmjs.com/cli/commands/npm-unpublish/) · [pnpm unpublish](https://pnpm.io/cli/unpublish)

На рабочем реестре проверены HTTPS, поиск в UI и `npm search`. На одноразовом экземпляре с той же конфигурацией проверены публикация и удаление через npm и pnpm, установка пакетов всех трёх scope и отказ читателю в публикации и удалении.

## 18. zot

Локальный OCI-реестр для собственных контейнерных образов и OCI-артефактов. [Документация](https://zotregistry.dev/admin-guide/admin-guide/)

### [ ] Подготавливаем директории, конфигурацию и Docker Compose

Конфигурация находится в `infra/environment/zot/`, постоянное хранилище образов и метаданных — в `data/zot/`. Закрепляем версию и digest полного официального образа с поддержкой UI, включаем расширение UI и необходимые ему расширения. Настраиваем healthcheck; отдельную БД не добавляем.

### [ ] Настраиваем секреты и авторизацию

Для UI используем штатный OIDC через Authentik, если он поддерживается выбранной версией и проходит проверку. Настраиваем OIDC-клиент и доступ группы `authentik Admins` через OpenTofu. Для Docker/OCI-клиентов и автоматизации используем поддерживаемый zot способ машинной авторизации. Управляемые секреты храним в OpenBao, при повторном запуске не меняем. Правила доступа к репозиториям задаём в нативной конфигурации zot; анонимную запись запрещаем. [Authentication and Authorization](https://zotregistry.dev/articles/authn-authz/)

### [ ] Настраиваем сетевую изоляцию и HTTPS через Nginx

Публикуем `https://zot.lan` через Nginx с сертификатом Infra. Порт реестра на хосте не публикуем. Проксируем OCI API и UI, учитываем загрузку больших слоёв и длительные запросы. Docker и другие OCI-клиенты должны доверять корневому CA без режима insecure registry.

### [ ] Подключаем к bootstrap и проверяем работу

Добавляем `infra bootstrap zot` и запуск в общий bootstrap. Проверяем готовность UI и API, авторизацию клиента, push и pull пробного образа, совпадение digest, отображение образа в UI и отказ в неавторизованной записи. Повторный bootstrap сохраняет опубликованные артефакты и учётные данные. Подключение конкретных сборок и workflows к реестру выполняем отдельно.

## 19. Kandev

### [ ] Подключаем репозиторий и исполнителя для проверки агентной задачи через UI

## 20. Semaphore UI

### [ ] Добавляем шаблон для инфраструктурной операции, запуск которой нужно делегировать

## 21. Unleash

### [ ] Подключаем приложение, когда первую функцию требуется включать по флагу

## 22. Promptfoo

### [ ] Запускаем оценку и открываем результаты, когда готовы модель, промпт и примеры с ожидаемыми ответами

## 23. OWASP ZAP

### [ ] Подключаем проверку веб-приложения или API в тестовом окружении

## 24. Portainer CE

### [ ] Подключаем панель, когда нужен обзор работающих контейнеров

Развёртыванием управляет Docker Compose.

## 25. Homepage

### [ ] Публикуем ссылки на сервисы после проверки их постоянных адресов

## 26. Windmill (кандидат)

### [ ] Сравниваем с Dagu на интеграции, для которой нужны скрипты, flows или worker Windmill

## 27. Langfuse

Langfuse собирает трассировки LLM-вызовов для анализа качества, задержек и потребления ресурсов. В общем bootstrap последовательно запускаются LiteLLM и Langfuse, затем на работающем шлюзе применяется стек `gateway`. `infra bootstrap litellm` работает независимо от доступности API Langfuse.

### [x] Подготавливаем директории и конфигурацию Langfuse

Конфигурация Langfuse находится в `infra/environment/langfuse/`. В Compose закреплены версии web, worker, PostgreSQL, ClickHouse, Valkey и SeaweedFS. Каждое хранилище использует отдельный постоянный том Docker. [Конфигурация](../infra/environment/langfuse/) · [Compose](../infra/compose/services/langfuse.yaml) · [Self-hosting](https://langfuse.com/self-hosting)

### [x] Инициализируем секреты Langfuse в OpenBao

Bootstrap получает пароли хранилищ и ключи приложения из `infra/kv/langfuse/runtime`. Он создаёт эту запись для пустой установки, а при наличии томов требует соответствующие runtime-секреты. Значения передаём в окружение процесса Compose. Не записываем значения секретов в Git, state OpenTofu или журналы. Токен OpenBao берём из `OPENBAO_ROOT_TOKEN` или `VAULT_TOKEN` либо запрашиваем в терминале. [Реализация](../infra/services/langfuse/automation/src/lib/credentials.ts)

### [x] Запускаем зависимости и Langfuse через bootstrap

`infra bootstrap` и `infra bootstrap langfuse` запускают зависимости, web и worker через Docker Compose и ждут успешных health checks всех шести контейнеров. Web проверяет доступность PostgreSQL, worker проверяет PostgreSQL, Valkey и активность обработчиков очередей. Повторный запуск с той же конфигурацией использует существующие контейнеры, тома и runtime-секреты. [Реализация](../infra/automation/bootstrap/src/startLangfuse.ts) · [Health checks](https://langfuse.com/self-hosting/configuration/health-readiness-endpoints)

### [x] Настраиваем сетевую изоляцию и авторизацию через Authentik

Nginx публикует `https://langfuse.lan` с существующей записью hosts и сертификатом Infra. Nginx и LiteLLM подключаются к web по внутренней сети `langfuse-web`. Worker и хранилища находятся в `langfuse-backend`. [Маршрут Nginx](../infra/environment/nginx/conf.d/services.conf) · [Compose](../infra/compose/services/langfuse.yaml)

Langfuse принимает браузерный вход через штатный OIDC. OpenTofu настраивает приложение, конфиденциальный клиент со строгим callback и привязку к `authentik Admins`. Bootstrap повторно использует секрет из `infra/kv/langfuse/oidc`, а OpenTofu передаёт его Authentik через write-only поле. [Стек Authentik](../infra/environment/authentik/stacks/langfuse/) · [OIDC Langfuse](https://langfuse.com/self-hosting/security/authentication-and-sso#authentik)

При первом входе администраторы Authentik получают роль `ADMIN` в организации `infra`. `infra bootstrap langfuse` создаёт проекты из каталога через штатную headless-инициализацию Langfuse OSS. Каждый проект получает собственные ingestion-ключи в `infra/kv/langfuse/projects/<id>`. Bootstrap сверяет зарегистрированный проект и проверяет ключи через API. При потере записи для существующего проекта или рассогласовании ключей оператор восстанавливает исходную пару. Исторический проект `LiteLLM` сохранён вместе с трассами. [Каталог проектов](../infra/environment/langfuse/projects.json) · [Headless initialization](https://langfuse.com/self-hosting/administration/headless-initialization)

### [ ] Настраиваем экспорт телеметрии LiteLLM в Langfuse

Проект определяется по предъявленному виртуальному ключу LiteLLM. Стек `gateway` передаёт ingestion-пару из OpenBao в именованные credentials LiteLLM через write-only поле и указывает эти credentials в настройке `langfuse_otel` ключа. OpenTelemetry v2 отправляет трассировку по внутренней сети. Проект выбирает `langfuse_project` в декларации ключа. Без привязки или до инициализации пары для нового проекта LiteLLM сохраняет запросы в собственной статистике, а экспорт для ключа пуст. [Ресурсы шлюза](../infra/environment/litellm/stacks/gateway/langfuse.tf) · [Интеграция LiteLLM](https://docs.litellm.ai/docs/observability/langfuse_integration)

Project соответствует проекту разработки, Session — сессии агента, Trace — запросу или связанной операции, Observation — отдельной операции. Метаданные уточняют источник телеметрии, потребителя, модель и провайдера. Для проектных ключей штатный экспорт исключает спаны PostgreSQL и Redis. В проверенных трассах HTTP-запрос был `SPAN`, вызовы модели — `GENERATION`. Один успешный вызов содержал токены и стоимость, неуспешная попытка с HTTP 429 имела нулевой расход.

Запросы к `/v1/responses` с тремя проектными ключами появились только в своих проектах. Запрос с общим ключом `paseo` появился только в статистике LiteLLM. Повторный план стека `gateway` пуст. Трассы содержат ID вызова и сессии, потребителя, Routing Group, провайдера, upstream-модель, ввод и вывод, вызов и результат инструмента, токены, стоимость и время до первого токена в потоковом ответе. Для приёмки остаются фактические имя и ID deployment, источник, Reasoning Effort, детализация попыток и видимость спанов авторизации и маршрутизации. Имя успешного deployment и источник сейчас определяются по ID из статистики LiteLLM и каталога шлюза. [Конфигурация LiteLLM](../infra/environment/litellm/config.yaml) · [Compose](../infra/compose/services/litellm.yaml)

### [ ] Проверяем интеграцию на реальных запросах из Paseo

- Отправляем контрольные запросы через `/v1/responses` с разными моделями и уровнями reasoning, сверяем записи Langfuse с журналом LiteLLM.
- Проверяем обычный вызов через Plus, контролируемое переключение на Pro при недоступности Plus и восстановление штатного приоритета. В трассировке различимы попытки и фактический источник успешного ответа.
- Проверяем полноту данных по потоковым ответам, tool calls, ошибкам и токенам. Не подменяем полную трассировку действий агента данными одного LLM-вызова.
- Проверяем фильтрацию и агрегацию по модели, источнику и потребителю, доступность данных через API Langfuse.
- Проверяем, что недоступность Langfuse не нарушает выполнение запросов LiteLLM, а повторный bootstrap не пересоздаёт существующие ресурсы и не дублирует интеграцию.

Сбор фактического расхода подписочных лимитов Plus/Pro, трассировка полного workflow Dagu/Paseo, эксперименты, управление промптами и аналитические дашборды — отдельные задачи. Расчётная стоимость LLM-вызова не является фактическим расходом лимита подписки.

## 29. StrictDoc (кандидат)

### [ ] Связываем требование из репозитория с проверкой на примере проекта

## 30. SpecForge (кандидат)

### [ ] Проверяем связь требования с проверкой на том же примере проекта и сравниваем результат со StrictDoc

## 31. SpecWeave (кандидат)

### [ ] На одной задаче проверяем, какие шаги SpecWeave добавляет к процессу GSD

## 32. Infisical (кандидат)

### [ ] Проверяем выдачу пробного секрета приложению в изолированном проекте

Рабочие секреты Infra хранятся в OpenBao.

## 33. HashiCorp Vault (кандидат)

### [ ] Сравниваем с Infisical политику доступа на пробном секрете в отдельном хранилище
