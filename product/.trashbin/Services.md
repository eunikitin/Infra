---
status: deprecated
---

> **Устаревший документ.** Каталог отражает прежний стенд, ручное подключение, старые пути infra/environment/ и статусы старого bootstrap. Эти сведения не задают состав, конфигурацию или состояние новой реализации. Не использовать как источник требований к новой реализации.
>
> Актуальные источники: [Архитектура конфигурации сервисов](./Архитектура%20конфигурации%20сервисов.md), [ROADMAP](./ROADMAP.md) и SERVICE.md соответствующих сервисов.

# Сервисы для ручного знакомства

Каталог инструментов с WebUI из [Stack.md](./Stack.md), включая альтернативы для сравнения. Сначала открываем интерфейсы и пробуем инструменты вручную; интеграции и агентные цепочки добавляем после сравнения.

Возможности настройки текущих компонентов и кандидатов перечислены в [InfrastructureAsCode.md](../InfrastructureAsCode.md). Желаемую конфигурацию разных форматов группируем по компонентам в [infra/environment/](../infra/environment/). Там находятся конфиги LiteLLM, OpenBao и Vault, включая стек OpenBao PKI для внутреннего CA. Единый Configuration Reconciler не реализован. Актуальные пути действующих конфигов, команды запуска, первый вход и HTTPS-адреса приведены в [инструкции инфраструктуры](../infra/README.md).

## Размещение и адреса

- Корневой [compose.yaml](../compose.yaml) сохранён без изменений для прежних команд и сценариев. Модульная альтернатива: [основной стек](../infra/compose/compose.yaml) включает файлы из [infra/compose/services/](../infra/compose/services/), [тестовая сборка](../infra/compose/compose.tests.yaml) добавляет проверки из [infra/compose/tests/](../infra/compose/tests/) с профилем `verification`. Приложение, его БД, worker и инициализаторы описаны вместе. Обе сборки используют проект `infra` и те же данные. Нужен Docker Compose 2.24.0 или новее; примеры команд с `-f` — в [инструкции запуска](../infra/README.md). Конфигурации — в `infra/<service>/` и [infra/services/](../infra/services/), постоянные данные — в `data/<service>/`.
- Постоянные локальные имена — `<service>.lan`, например `dagu.lan` и `litellm.lan`. Пользователь добавляет их в `hosts` вручную по [готовому списку](../infra/hosts.example); собственный DNS-сервер не используется.
- Сейчас используем HTTP и публикацию nginx на `127.0.0.1:80`: браузер и Docker находятся на одной машине. Для отдельного сервера нужны его постоянный LAN-IP в `hosts` и публикация nginx на соответствующем интерфейсе.
- Nginx обслуживает Dagu, LiteLLM и Verdaccio. Для ещё не подключённых сервисов nginx возвращает `503`, для неизвестного HTTP-имени — `404`. Запись в `hosts` ещё не означает, что приложение запущено.
- Системный `hosts` и настройки Windows пользователь меняет сам. Сервисы запускаются только в Docker; nginx и LiteLLM уже запущены, остальные подключения выполняются отдельно.

## Волна 1 — nginx и вход по именам

| Волна | Инструмент | Локальный адрес | Назначение / условия | Статус |
| --- | --- | --- | --- | --- |
| 1 | nginx | [infra.lan](http://infra.lan), [nginx.lan](http://nginx.lan) | Проверочная страница первой волны; затем обратный прокси к WebUI приложений. | Запущен; конфигурация и health проверены |

Запуск, проверки и ручное обновление `hosts` описаны в [инструкции инфраструктуры](../infra/README.md). Конфигурация входа: [nginx.conf](../infra/environment/nginx/nginx.conf), [список имён](../infra/hosts.example).

## Следующие волны — WebUI

Волны 2–6 — предварительная группировка. Для Dagu из второй волны подготовлены контейнеры и проксирование. LiteLLM из четвёртой волны добавлен и запущен раньше остальных по отдельному решению. Verdaccio из шестой волны запущен.

| Волна | Инструмент | Локальный адрес | Назначение / условия | Статус |
| --- | --- | --- | --- | --- |
| 2 | [Dagu](https://docs.dagu.sh/server-admin/deployment/docker-compose) | [dagu.lan](https://dagu.lan) | Workflows, история и логи. Вход через Authentik для группы `authentik Admins`. [Конфигурация](../infra/environment/dagu/config.yaml) | Включён в `infra bootstrap` |
| 2 | [Windmill](https://www.windmill.dev/docs/advanced/self_host) | — | Скрипты, flows и приложения. | [Кандидат для сравнения с Dagu](./Bootstrap.md#26-windmill-кандидат) |
| 2 | [Kandev](https://kandev.ai/docs/docker) | [kandev.lan](http://kandev.lan) | Задачи и работа агентов; подключение реальных агентов — отдельный шаг. | Запланирован |
| 3 | [Forgejo](https://forgejo.org/docs/latest/admin/installation/docker/) | [forgejo.lan](http://forgejo.lan) | Git, задачи, PR и интерфейс Actions; runner для выполнения Actions подключается отдельно. | Запланирован |
| 3 | [Semaphore UI](https://semaphoreui.com/docs/admin-guide/installation) | [semaphore.lan](http://semaphore.lan) | Проекты, шаблоны и история запуска инфраструктурных сценариев. | Запланирован |
| 3 | [Unleash](https://docs.getunleash.io/get-started/quickstart) | [unleash.lan](http://unleash.lan) | Feature flags, стратегии и окружения. | Запланирован |
| 3 | [StrictDoc](https://strictdoc.readthedocs.io/en/stable/stable/docs/strictdoc_01_user_guide.html#SECTION-UG-Web-server) | [strictdoc.lan](http://strictdoc.lan) | Документы, требования и связи; нужен небольшой пример проекта. | Запланирован |
| 3 | [SpecForge](https://github.com/Monotoba/specforge#web-ui) | [specforge.lan](http://specforge.lan) | Браузерный клиент к локальному daemon; планируется собственный Dockerfile и тестовый проект. | Запланирован |
| 3 | [SpecWeave](https://github.com/anton-abyzov/specweave) | [specweave.lan](http://specweave.lan) | Dashboard проекта; требуется подготовленный пример и упаковка CLI/dashboard в контейнер. | Запланирован |
| 4 | [LiteLLM Proxy](https://docs.litellm.ai/docs/proxy/ui) | [litellm.lan/ui](http://litellm.lan/ui) | Модели, виртуальные ключи, использование и MCP Gateway; добавлен отдельный PostgreSQL. [Конфигурация и первый вход](../infra/services/litellm/README.md). | Запущен; health, вход и API проверены; реальные модели/MCP не подключены |
| 4 | [Langfuse](https://langfuse.com/self-hosting/deployment/docker-compose) | [langfuse.lan](https://langfuse.lan) | Трассы LLM, промпты, оценки и датасеты. | Запущен, вход через Authentik, принимает трассы LiteLLM |
| 4 | [Arize Phoenix](https://arize.com/docs/phoenix/self-hosting/deployment-options/docker) | [phoenix.lan](http://phoenix.lan) | Трассы, оценки и эксперименты. | Запланирован |
| 4 | [Promptfoo](https://www.promptfoo.dev/docs/usage/self-hosting/) | [promptfoo.lan](http://promptfoo.lan) | Просмотр и сравнение результатов оценок; для содержательного UI нужен пример результатов. | Запланирован |
| 5 | [Grafana](https://grafana.com/docs/grafana/latest/introduction/) | [grafana.lan](http://grafana.lan) | Дашборды и просмотр телеметрии. | Запланирован |
| 5 | [Prometheus](https://prometheus.io/docs/prometheus/latest/getting_started/) | [prometheus.lan](http://prometheus.lan) | Запросы к метрикам и состояние targets. | Запланирован |
| 5 | [Alloy](https://grafana.com/docs/alloy/latest/troubleshoot/debug/) | [alloy.lan](http://alloy.lan) | Служебный UI состояния и диагностики компонентов сбора телеметрии. | Запланирован |
| 5 | [Uptime Kuma](https://github.com/louislam/uptime-kuma) | [uptime-kuma.lan](http://uptime-kuma.lan) | Мониторы доступности, история и страницы статуса. | Запланирован |
| 5 | [Homepage](https://gethomepage.dev/) | [homepage.lan](http://homepage.lan) | Портал ссылок и виджеты сервисов. | Запланирован |
| 5 | [ntfy](https://docs.ntfy.sh/subscribe/web/) | [ntfy.lan](http://ntfy.lan) | Подписка на темы и чтение уведомлений в браузере. | Запланирован |
| 6 | [Portainer CE](https://docs.portainer.io/start/install-ce/server/docker/linux) | [portainer.lan](http://portainer.lan) | Управление Docker; доступ к Docker API потребуется на его волне. | Запланирован |
| 6 | [Authentik](https://docs.goauthentik.io/install-config/install/docker-compose/) | [authentik.lan](https://authentik.lan) | Пользователи, приложения, политики и SSO. Стек OpenTofu настраивает доступ к Dagu через встроенный outpost. | Включён в `infra bootstrap` |
| 6 | [Infisical](https://infisical.com/docs/self-hosting/overview) | [infisical.lan](https://infisical.lan) | Проекты, окружения, секреты и права. [Ручная настройка](../infra/services/infisical/README.md). | Штатные контейнеры; начальная настройка пользователем, автоматическое создание аккаунтов и демопроектов удалено |
| 6 | [OpenBao](https://openbao.org/docs/) | [openbao.lan/ui/](https://openbao.lan/ui/) | Хранилище секретов с постоянным Raft и [MCP](../infra/services/openbao-mcp/README.md) на `127.0.0.1:3002/mcp`. [Запуск](../infra/services/openbao/README.md). | Штатные контейнеры; инициализация, unseal, доступы и настройки клиентов выполняются пользователем |
| 6 | [HashiCorp Vault](https://developer.hashicorp.com/vault/docs) | [vault.lan/ui/](https://vault.lan/ui/) | Хранилище секретов с постоянным Raft и официальным [MCP](../infra/services/vault-mcp/README.md) на `127.0.0.1:3003/mcp`. [Запуск](../infra/services/vault/README.md). | Запущены штатные контейнеры; Vault не инициализирован и sealed, токены и клиенты не настроены |
| 6 | [Kopia](https://kopia.io/docs/reference/command-line/common/server-start/) | [kopia.lan](http://kopia.lan) | HTML UI серверного режима; для пробы нужен отдельный тестовый репозиторий резервных копий. | Запланирован |
| 6 | [Verdaccio](https://www.verdaccio.org/docs/what-is-verdaccio/) | [verdaccio.lan](https://verdaccio.lan/) | Приватные npm-пакеты `@infra/*`, `@guildmaster/*` и `@fatemystery/*`. | Запущен, вход через `htpasswd` |
| 6 | [zot](https://zotregistry.dev/latest/admin-guide/admin-getting-started/) | [zot.lan](http://zot.lan) | Каталог OCI-артефактов; нужен полный образ с UI и включённое расширение UI. | Запланирован |
| 6 | [OWASP ZAP](https://www.zaproxy.org/docs/docker/webswing/) | [zap.lan/zap](http://zap.lan/zap) | Настольный интерфейс в браузере через WebSwing; не отдельное веб-приложение. | Запланирован |

## Границы списка

Playwright, Jira, Tailscale и AdGuard Home исключены по решению пользователя. От собственного DNS-сервера отказались; локальные имена добавляем в `hosts` вручную.

Инструменты без WebUI пока пропускаем. Garage и Headscale со сторонними панелями не включаем; Loki и Tempo не получают отдельных адресов WebUI, их данные можно будет смотреть через Grafana. Вспомогательные БД и другие зависимости добавляются вместе с соответствующим сервисом в общий Compose, без отдельных пользовательских доменов.
