# Запуск инфраструктуры

Один [Compose](../compose.yaml) содержит nginx, локальный CA `step-ca`, Authentik, Infisical, Dagu, Windmill с его PostgreSQL, worker и вспомогательным сервисом редактора, а также LiteLLM с отдельным PostgreSQL. Каталог приложений и их домены — в [Services.md](../product/Services.md). Остальные контейнеры добавим следующими волнами в этот же Compose.

Переход к [целевой структуре](STRUCTURE.md) начат с [CA](services/step-ca/README.md), инициализаторов сервисов и [проверок инфраструктуры](tests/README.md). Основные конфигурации остальных сервисов пока находятся в прежних каталогах.

Собственный DNS-сервер не используется. Пользователь вручную добавляет локальные имена в системный `hosts`; конфигурация не изменяет Windows, роутер или VPN.

## Адреса

- `infra.lan` и `nginx.lan` — проверочная страница nginx.
- [dagu.lan](https://dagu.lan), [windmill.lan](https://windmill.lan), [litellm.lan/ui](https://litellm.lan/ui), [authentik.lan](https://authentik.lan) и [infisical.lan](https://infisical.lan) — интерфейсы добавленных приложений.
- `<сервис>.lan` — адрес приложения из каталога. Для ещё не подключённых сервисов nginx отвечает HTTP 503 с его названием.
- Неизвестный HTTP Host получает 404. Готовый список имён для ручного добавления находится в [hosts.example](hosts.example).

Сервисы используют прямые имена второго уровня, например `dagu.lan`; `infra.lan` — только адрес проверочной страницы. В примере `hosts` указан `127.0.0.1`, соответствующий публикации nginx на `127.0.0.1:443`: браузер и Docker работают на одной машине. Порт `127.0.0.1:80` перенаправляет известные сервисы на HTTPS. Для отдельного сервера нужны его постоянный LAN-IP в `hosts` и публикация nginx на соответствующем LAN-интерфейсе в Compose.

Внутри Compose сохраняется встроенное разрешение имён Docker: nginx обращается к backend-контейнерам по именам `dagu`, `windmill` и `litellm`. Алиасы `dagu.lan`, `windmill.lan`, `litellm.lan`, `infra.lan` и `nginx.lan` ведут на nginx внутри сети Docker. Это не отдельный DNS-сервис домашней сети.

## Запуск вручную

Нужен уже установленный и работающий Docker с Linux containers и Compose. Все сервисы, включая CA, работают в Docker. Порты `127.0.0.1:80` и `127.0.0.1:443` должны быть свободны.

Если раньше пользователь указывал CoreDNS как системный DNS или DNS на роутере, сначала следует самостоятельно вернуть обычную настройку DNS. После удаления его контейнера прежний адрес DNS перестанет отвечать.

Из корня репозитория:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/https.ps1
docker compose ps
```

Скрипт [https.ps1](https.ps1) создаёт каталоги данных и отсутствующие локальные секреты Authentik, Windmill и LiteLLM, инициализирует CA, выпускает сертификат и запускает Compose с ожиданием готовности. Технические env-файлы Infisical подготавливаются отдельно; его аккаунты и проекты скрипт не создаёт. Повторный запуск сохраняет существующий CA, секреты и базы. Инструкции приложений: [Infisical](services/infisical/README.md), [Windmill](windmill/README.md), [LiteLLM](litellm/README.md). Файлы секретов исключены из Git.

После первого запуска установите [root_ca.crt](../data/pki/trust/root_ca.crt) в Windows вручную по инструкции ниже. Выпуск и продление серверных сертификатов, reload nginx и доверие CA в контейнерах настраиваются автоматически; подробности — в [инструкции PKI](services/step-ca/README.md).

Если nginx уже работал до добавления приложений, после `up -d` применить обновлённые маршруты:

```powershell
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

Образы имеют фиксированные версии и скачиваются при запуске, если отсутствуют локально. Состояние CA и сертификаты сохраняются между запусками. Автоматический перезапуск приложений отключён; режим работы фонового продления сертификатов описан в [инструкции PKI](services/step-ca/README.md).

## Первый вход

- [Infisical](services/infisical/README.md): открыть [infisical.lan](https://infisical.lan), пройти существующий Authentik gateway и вручную создать администратора в первоначальном мастере. Проекты, секреты и машинные доступы настраиваются пользователем; их автоматическое создание отключено.
- [Dagu](dagu/README.md): открыть [dagu.lan](https://dagu.lan); браузерный доступ защищён Authentik. Настройка учётных записей описана в [инструкции безопасности](authentik/README.md).
- [Windmill](windmill/README.md): первый вход `admin@windmill.dev` / `changeme`; в мастере заменить стандартную учётную запись своими данными, проверить Base URL `https://windmill.lan`, затем создать workspace. Это пароль приложения, не пароль PostgreSQL.
- [LiteLLM](litellm/README.md): открыть [litellm.lan/ui](https://litellm.lan/ui), логин `admin`, пароль — `UI_PASSWORD` из локального [.env](litellm/.env). Он отличается от master key API. Реальные модели и MCP-серверы пока не подключены.

Порты Dagu, Windmill, LiteLLM и PostgreSQL доступны только внутри Compose. nginx проксирует запросы, WebSocket и потоковые ответы. Ключи агентов, доступ к Docker хоста и реальные проекты не подключены.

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

Ожидается HTTP 200 для nginx, Windmill и LiteLLM на health-адресах; защищённый Dagu без сессии перенаправляет в Authentik. Для Kandev ожидается HTTP 503, для неизвестного HTTP Host — 404. Неизвестные HTTPS-имена не получают доверенный сертификат. Во время инициализации приложения nginx может отвечать 502; состояние проверять через `docker compose ps` и журналы. Доверие CA в реальных контейнерах проверяет [tests/integration/https/verify.ps1](tests/integration/https/verify.ps1). Проверка health не заменяет ручное знакомство с интерфейсом.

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

Браузерные проверки охватывают доверенный HTTPS, вход Authentik, доступ к Dagu, Secure cookies, отказ пользователю без группы и защиту от обхода. Infisical проверяется только чтением состояния через gateway: тест не создаёт администратора и не входит в Infisical. Прежние API-bootstrap, renderer и демонстрационные данные удалены; настройка Infisical оставлена пользователю. Безопасные результаты — [browser-summary.json](../data/security/browser-summary.json) и [tls-renewal-summary.json](../data/security/tls-renewal-summary.json). Реальные модели, MCP-серверы, сложные workflows и локальная сеть при включённом VPN остаются за границами этих проверок. Доверие Windows пользователь устанавливает вручную; системный `hosts` и настройки Windows автоматически не изменяются.
