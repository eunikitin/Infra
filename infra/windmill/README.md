# Windmill

Адрес: [https://windmill.lan](https://windmill.lan). Конфигурация включена в общий [compose.yaml](../../compose.yaml); записи `hosts`, nginx и ручная установка корневого CA описаны в [общей инструкции](../README.md).

## Состав

| Сервис Compose | Назначение |
| --- | --- |
| `windmill` | Windmill Community Edition 1.881.1: WebUI и API, порт 8000 внутри Docker. |
| `windmill-db` | PostgreSQL 18.7: настройки, пользователи, scripts, flows, очередь и результаты. |
| `windmill-worker` | Один worker группы `default`, который исполняет ручные задания. |
| `windmill-extra` | Подсказки редактора (LSP), gateway WebSocket и отладчик. Multiplayer выключен. |

Версии сверены с [релизом Windmill](https://github.com/windmill-labs/windmill/releases/tag/v1.881.1) и [официальной конфигурацией этого релиза](https://github.com/windmill-labs/windmill/blob/v1.881.1/docker-compose.yml). nginx направляет обычные запросы в `windmill:8000`, а `/ws/`, `/ws_mp/` и `/ws_debug/` — в gateway `windmill-extra:3000`, сохраняя путь и поддержку WebSocket.

## Первый запуск

[Общий launcher](../https.ps1) создаёт отсутствующий локальный `.env` с отдельным случайным паролем PostgreSQL. При повторном запуске существующий файл сохраняется; он исключён из Git. [.env.example](./.env.example) описывает формат для ручного переноса: `POSTGRES_PASSWORD` и пароль в `DATABASE_URL` должны совпадать. Пароль базы отличается от пароля входа в WebUI.

Из корня репозитория:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/https.ps1
docker compose ps
```

После первого запуска вручную установите [корневой сертификат](../../data/pki/trust/root_ca.crt) в «Доверенные корневые центры сертификации» текущего пользователя Windows по [общей инструкции](../README.md). Остальные действия с CA, выпуском и продлением сертификатов выполняются автоматически.

В свежем экземпляре откройте [windmill.lan](https://windmill.lan) и войдите: **`admin@windmill.dev` / `changeme`**. В мастере Quick setup проверьте Base URL `https://windmill.lan`; в Root login замените стандартную учётную запись своими email и паролем. Пропуск этого шага сохраняет стандартный superadmin. Затем создайте собственный workspace. Это [штатный порядок первого входа](https://www.windmill.dev/docs/advanced/self_host#first-time-login). Для существующего экземпляра launcher автоматически переводит прежний локальный Base URL на HTTPS через [миграцию](../services/windmill/migrations/https.sql); пользовательские адреса сохраняются.

Ключи моделей и внешние интеграции для открытия UI и простого скрипта не нужны. AI и OAuth в мастере можно оставить пустыми. Для скачивания зависимостей, подсказок и resource types контейнеры могут обращаться в интернет.

## Что попробовать вручную

1. В своём workspace создайте Python script с `def main(name: str = "Infra"): return {"hello": name}`. Запустите его через UI и проверьте результат и журнал.
2. Создайте flow из двух простых шагов, передайте результат первого во второй и откройте историю запуска.
3. Сохраните script и flow. После обычного `docker compose down`, затем `docker compose up -d` проверьте, что они остались.

Готовность API и worker можно посмотреть на [странице состояния](https://windmill.lan/api/health/status). Если задание осталось в очереди, проверьте Workers в UI и журналы:

```powershell
docker compose logs --tail 100 windmill windmill-worker windmill-extra windmill-db
```

## Данные и границы текущей конфигурации

| Каталог относительно корня | Содержимое |
| --- | --- |
| [data/windmill/postgres/](../../data/windmill/postgres/) | Кластер PostgreSQL. Для образа 18 смонтирован родительский `/var/lib/postgresql`. |
| [data/windmill/worker-cache/](../../data/windmill/worker-cache/) | Кэш зависимостей worker. |
| [data/windmill/worker-logs/](../../data/windmill/worker-logs/) | Общие файловые журналы Windmill. |
| [data/windmill/extra-cache/](../../data/windmill/extra-cache/) | Кэш LSP. |

Рабочие данные остаются при `docker compose down`. Переменные `POSTGRES_*` инициализируют только новый кластер: после первого запуска замена пароля в `.env` сама по себе пароль в PostgreSQL не изменит. Каталог PostgreSQL нельзя переносить в образ другой основной версии без миграции.

Worker и отладчик запускаются без `privileged` и без Docker socket. NSJAIL и отдельные PID namespaces заданий выключены: запускайте только свои доверенные скрипты. Задание может прочитать окружение worker и его пароль базы. Это [ограничение выбранного режима изоляции](https://www.windmill.dev/docs/advanced/security_isolation), которое нужно устранить перед исполнением недоверенного кода или совместной эксплуатацией. Подписанные запросы LSP/отладчика включены; разрешённый Origin отладчика — `https://windmill.lan`.

Доступ с хоста идёт через nginx по HTTPS; [локальный CA](../services/step-ca/README.md) автоматически выпускает и продлевает сертификат. Worker и вспомогательный сервис получают публичный корень и общий CA bundle; настройки [доверия клиентов](../tests/integration/https/README.md) охватывают стандартные Python, Node.js, Deno, curl, Git и Go-клиенты, сохраняя публичные корни. Для программ с собственным truststore доверие настраивается в самой программе.

21.11.2026 проверены запуск контейнеров, HTTPS, API health и настоящее временное Python-задание: параметры CA передаются в задание, TLS-проверка работает, публичные корни сохраняются. Тестовое содержимое очищено, собственная тестовая сессия отозвана; процедура описана в [проверках клиентов](../tests/integration/https/README.md). Браузерный onboarding, сложные scripts/flows, SSO Windmill, внешние triggers, отдельные native workers и Enterprise-компоненты этим не проверены.
