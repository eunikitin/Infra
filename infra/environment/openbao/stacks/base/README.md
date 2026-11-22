# OpenBao: базовая конфигурация

Этот OpenTofu root module описывает namespace `infra` верхнего уровня OpenBao в [namespaces.tf](./namespaces.tf), KV v2 mount `kv` внутри него в [mounts.tf](./mounts.tf) и запись существующего ключа LiteLLM в [secrets.tf](./secrets.tf). Все три ресурса созданы согласованными планами; значение ключа проверено через API без его вывода. Политики, auth methods и дополнительные токены в конфигурацию не входят. Контейнером OpenBao продолжает управлять основной Compose.

[versions.tf](./versions.tf) закрепляет OpenTofu `1.13.9` и провайдер `hashicorp/vault` `5.13.0`. На OpenBao `2.7.3` проверены namespace, KV v2 mount и создание реального секрета через `vault_kv_secret_v2`; API подтвердил совпадение значения с источником, повторный план не содержит изменений. Результат не распространяется на остальные ресурсы и все операции провайдера.

## Проверенный результат

22 ноября 2026 года первым согласованным применением создан namespace `infra` верхнего уровня: `1 added, 0 changed, 0 destroyed`. Его OpenTofu resource ID — `infra/`.

Проверки после применения:

- HTTP API `GET /v1/sys/namespaces/infra` вернул `200` и `path = "infra/"`.
- Повторный `tofu plan -detailed-exitcode` обновил сведения о namespace и завершился с кодом `0`: `No changes`.
- На этом этапе локальный state содержал один управляемый ресурс — `vault_namespace.infra`.

Изменение и удаление namespace не проверялись. Дополнительные токены, политики и auth methods не создавались; следующий этап добавил только KV v2 mount.

## Применённое KV v2 хранилище

[mounts.tf](./mounts.tf) задаёт `vault_mount.infra_kv`: `namespace = "infra"`, `path = "kv"`, `type = "kv"`, `options.version = "2"`. Namespace задан ссылкой на существующий ресурс `vault_namespace.infra`, а `prevent_destroy = true` блокирует запланированное удаление или замену mount при сохранённом resource block.

Форматирование и валидация пройдены. Второй сохранённый план применён после подтверждения пользователя: `1 added, 0 changed, 0 destroyed`, создан только `vault_mount.infra_kv` с ID `kv`. План сохранён в `data/iac/openbao/base/infra-kv.tfplan`, читаемая копия — в `infra-kv.plan.txt` рядом с ним.

Проверки после создания mount:

- `GET /v1/sys/mounts` с `X-Vault-Namespace: infra` вернул `200`, `kv/` имеет `type = "kv"` и `options.version = "2"`.
- Перечисление `kv/metadata/` вернуло `404` без ключей: новое KV-хранилище пустое. Значения секретов не записывались.
- Повторный `tofu plan -detailed-exitcode` прочитал оба ресурса и завершился с кодом `0`: `No changes`.
- На этом этапе локальный state содержал ровно два управляемых ресурса: `vault_namespace.infra` и `vault_mount.infra_kv`.

Изменение и удаление mount не проверялись. Следующий этап проверил создание реального секрета и чтение его значения через API.

Внутри `kv` используем пути по сервису-владельцу, назначению и потребителю. Примеры соглашения об именовании:

| Путь относительно namespace `infra` | Назначение |
| --- | --- |
| `kv/authentik/oidc/windmill` | Пара client ID и client secret для Windmill |
| `kv/windmill/database` | Учётная запись БД Windmill |
| `kv/litellm/clients/dagu` | Отдельный доступ исполнителя Dagu к LiteLLM |
| `kv/openai/keys/litellm` | Ключ OpenAI для LiteLLM |

Эти примеры не создают секреты или пустые каталоги. Один объект хранит связанные поля одной учётной записи; разные потребители и права получают отдельные объекты. Продуктовые секреты позднее размещаются в namespace продукта.

## Записанный существующий ключ LiteLLM

[secrets.tf](./secrets.tf) описывает ресурс `vault_kv_secret_v2.litellm_master_key`: namespace `infra`, mount `kv`, имя `litellm/master-key`, строковое поле `value`. [variables.tf](./variables.tf) объявляет входную переменную `litellm_master_key` как `sensitive`. Новое значение не генерировалось; источник — существующий [env-файл LiteLLM](../../../../services/litellm/.env).

[Исполнитель openbao.ps1](../../../../automation/executors/opentofu/openbao.ps1) читает только нужное присваивание, не исполняет env-файл и передаёт значение через `TF_VAR_litellm_master_key`. После выполнения окружение и рабочий каталог восстанавливаются, включая случай ошибки. По умолчанию выполняется `Plan`; `Apply` требует явного выбора действия. `Show` выводит только обычное представление плана со скрытым значением. Сам план и state содержат значение открытым текстом согласно принятому режиму хранения.

Локальный env-файл остаётся исходным источником на этапе копирования в OpenBao. Работающий LiteLLM не переключается на OpenBao, контейнер не перезапускается и его ключ не меняется. Доставка из OpenBao потребителю будет отдельным изменением.

Проверки подготовки: форматирование и валидация пройдены, Compose валиден; 17 изолированных [проверок исполнителя](../../../../tests/unit/opentofu/launcher.tests.ps1) пройдены без реальных Docker/API-вызовов. API metadata подтвердил отсутствие целевого пути. Сохранённый план `data/iac/openbao/base/litellm-master-key.tfplan` с единственным созданием секрета применён после подтверждения пользователя: `1 added, 0 changed, 0 destroyed`. Читаемая копия `litellm-master-key.plan.txt` скрывает значение. OpenTofu resource ID — `kv/data/litellm/master-key`.

Проверки после применения 22 ноября 2026 года:

- Исполнитель `Verify` получил HTTP `200`, подтвердил точное совпадение значения с исходным ключом в памяти и версию KV `1`; значение не выводилось.
- Повторный `Plan` прочитал все три ресурса и показал `No changes`; JSON сохранённого плана подтвердил отсутствие изменений.
- На этом этапе локальный state содержал ровно три управляемых ресурса: namespace, mount и секрет. Номер serial после применения — `3`.
- Хеш исходного env-файла не изменился при применении и проверке. LiteLLM не перезапускался, новый ключ не генерировался.

Повторный план сохранён отдельно как `litellm-master-key-after-apply.tfplan`, чтобы сохранить первоначальный согласованный план. Обновление и удаление секрета, import и обнаружение произвольного изменения значения вне OpenTofu не проверялись.

У закреплённого провайдера есть ограничение: `vault_kv_secret_v2` читает API, но прочитанное значение не синхронизирует обратно в `data_json`; вычисляемый атрибут `data` также не следует использовать для проверки. Поэтому `No changes` не доказывает совпадение содержимого секрета. Действие `Verify` отдельно читает API, сравнивает значение с исходным env-файлом в памяти и выводит только результат совпадения и номер версии. [Закреплённый код провайдера](https://github.com/hashicorp/terraform-provider-vault/blob/v5.13.0/vault/resource_kv_secret_v2.go).

Без CAS создание ресурса способно записать новую версию в уже существующий путь. Перед первым применением проверяем отсутствие объекта через metadata; существующий неуправляемый объект сначала требует разбора владения. `prevent_destroy` защищает от запланированного удаления или замены при наличии resource block; `delete_all_versions = false` отключает режим постоянного удаления всех версий при удалении этого ресурса.

## Доступ и состояние

[provider.tf](./provider.tf) получает адрес и существующий API-токен через `VAULT_ADDR` и `VAULT_TOKEN`. Значение токена не входит в конфигурацию и не должно попадать в Git. Токену нужны права на namespace `infra` в корневом пространстве, mount `kv` внутри `infra`, запись и чтение `kv/data/litellm/master-key`, чтение metadata, а также `read` на `auth/token/lookup-self` для проверки самого токена провайдером. Первоначальный доступ к уже инициализированному и открытому OpenBao является входным секретом запуска; этот stack его не выпускает.

`skip_child_token = true` отключает создание провайдером промежуточного токена, включая этап планирования. Runtime явно очищает `VAULT_NAMESPACE` и `TERRAFORM_VAULT_NAMESPACE_IMPORT`, а провайдер отключает выбор namespace из токена: `infra` создаётся на верхнем уровне. Ресурсы внутри `infra` задают namespace явно.

[versions.tf](./versions.tf) настроен на backend `pg` со схемой `openbao_base` в отдельном [PostgreSQL](../../../../services/tofu-state/README.md). Runtime подключается к БД `opentofu` во внутренней Docker-сети `infra_tofu-state`. Исполнитель читает `POSTGRES_PASSWORD` из локального [secrets/tofu-state/.env](../../../../../secrets/tofu-state/.env), передаёт его через `PGPASSWORD` и восстанавливает прежнее окружение после команды. `-StateEnvFile` выбирает другой входной файл; пароль не передаётся аргументом и не записывается в HCL.

22 ноября 2026 года существующий local state перенесён в PostgreSQL; содержимое всех трёх ресурсов совпало с резервной копией. Новый план `postgresql-migration.tfplan` прочитал все три ресурса и показал `No changes`; `Verify` подтвердил HTTP `200`, совпадение ключа и версию KV `1`. Apply OpenBao при переносе не выполнялся. `Init`, `Plan` и `Apply` используют общий локальный файл блокировки `.operation.lock`; PostgreSQL backend дополнительно обеспечивает штатную блокировку state.

Канонический state находится в PostgreSQL. В `data/iac/openbao/base/` остаются `.terraform` с метаданными backend и сохранённые планы. Исходный state и прежние планы сохранены в [резервной копии переноса](../../../../../data/iac/openbao/migrations/local-to-pg-20261122T110223Z-dc6b3aecaacf47e29ac982052660bc3e/) и выведены из активного использования. В Git остаются `.tf` и `.terraform.lock.hcl`. Для восстановления нужны резервные копии state в PostgreSQL; локальные планы и исходный state до миграции их не заменяют.

Изолированные [проверки исполнителя](../../../../tests/unit/opentofu/launcher.tests.ps1) пройдены. Они дополняют фактическую проверку плана и API.

По решению пользователя от 22 ноября 2026 года state и сохранённые планы оставляем без шифрования, в том числе при наличии в них секретов. Текущий состав stack — namespace `infra`, KV v2 mount `kv` и записанный существующий ключ LiteLLM; применение новых изменений выполняется по согласованному плану. Шифрование и машинная аутентификация остаются отдельными этапами; [целевая архитектура](../../../../../product/InfrastructureAutomation.md) сохранена для дальнейшей работы.

`prevent_destroy = true` блокирует удаление и замену namespace через план, пока этот resource block присутствует в конфигурации. Если namespace уже существует, его сначала нужно импортировать в этот state; повторно создавать или удалять существующий namespace не следует.

## Запуск в Docker

Отдельный [compose.tofu.yaml](../../../../compose/compose.tofu.yaml) запускает инструментальный контейнер из [Dockerfile](../../../../runtimes/tools/opentofu/Dockerfile). Он не запускает и не перенастраивает сервисы OpenBao и PostgreSQL. Адрес `http://openbao:8200` доступен во внутренней сети уже работающего Compose-проекта `infra`, PostgreSQL — в сети `infra_tofu-state`; отдельная сеть runtime обеспечивает доступ к реестру провайдеров. Docker socket и Windows `hosts` не используются.

PostgreSQL и OpenBao должны быть запущены, локальный файл пароля БД заполнен. Команды из корня репозитория:

```powershell
docker compose -f infra/compose/compose.tofu.yaml build openbao-tofu
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Init
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Validate
```

Перед планированием исполнитель должен получить `VAULT_TOKEN` из окружения процесса запуска. Пароль PostgreSQL и ключ LiteLLM исполнитель прочитает из соответствующих локальных env-файлов; значения в аргументах команд не передаются:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Plan
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Show
```

План по умолчанию сохраняется как `data/iac/openbao/base/openbao-base.tfplan`. При неизменной конфигурации и исходном значении после миграции ожидается `No changes`. `-LiteLlmEnvFile` позволяет явно выбрать исходный env-файл LiteLLM, `-PlanName` — другое имя плана в том же каталоге данных. Для следующих изменений создаётся и согласовывается новый план; прежние планы local backend не применяются.

При пустом state план создания нового ресурса может строиться без проверки токена и обращения к API namespace. Успешный `plan` сам по себе не подтверждает доступ к OpenBao. Перед применением отдельно проверяем токен через `auth/token/lookup-self` и наличие namespace через `sys/namespaces/infra`; ответ `403` означает ошибку доступа, а не отсутствие namespace.

После успешной проверки доступа, просмотра и согласования именно этого сохранённого плана:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Apply
powershell -NoProfile -ExecutionPolicy Bypass -File ./infra/automation/executors/opentofu/openbao.ps1 -Action Verify
```

Необязательный `-ExpectedPlanSha256` связывает `Apply` с проверенным хешем файла. Команд применения по умолчанию, автоматического bootstrap и `-auto-approve` нет. Повторный план и успешный `Verify` проверяют конфигурацию и фактическое значение отдельно.

Официальные источники: [ресурс vault_namespace](https://registry.terraform.io/providers/hashicorp/vault/5.13.0/docs/resources/namespace), [ресурс vault_mount](https://registry.terraform.io/providers/hashicorp/vault/5.13.0/docs/resources/mount), [ресурс vault_kv_secret_v2](https://registry.terraform.io/providers/hashicorp/vault/5.13.0/docs/resources/kv_secret_v2), [KV v2 OpenBao](https://openbao.org/docs/secrets/kv/kv-v2/), [API namespaces OpenBao](https://openbao.org/docs/api/system/namespaces/), [параметры провайдера](https://registry.terraform.io/providers/hashicorp/vault/5.13.0/docs), [сборка Docker-образа OpenTofu](https://opentofu.org/docs/intro/install/docker/).
