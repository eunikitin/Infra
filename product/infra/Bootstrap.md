# Bootstrap

`infra bootstrap` подготавливает выбранный кластер на основе его композиционного пакета. Для первоначального развёртывания управляющего кластера управляющий код, базовые сервисные пакеты и необходимые зависимости должны быть доступны независимо от ещё не запущенного собственного Verdaccio. Повторный запуск использует уже созданное состояние: базы данных, секреты и ресурсы не пересоздаются без необходимости.

Отличие от sync: при первом запуске ещё нет OpenBao, PostgreSQL для state и API сервисов, через которые OpenTofu сможет применить конфигурацию.

## Управляющий сценарий

Пример последовательности для базовых сервисов, Authentik, Langfuse и LiteLLM:

```typescript
interface BootstrapOptions {
    consumers: readonly ExtensionSource[];
    requestSecret: (request: SecretRequest) => Promise<string>;
    confirmPlan: (plan: ConfigurationPlan) => Promise<boolean>;
}

async function bootstrap(
    context: OperationContext,
    options: BootstrapOptions,
): Promise<void> {
    const extensions = collectExtensions(options.consumers);

    // Генерация файлов, необходимых для запуска контейнеров.
    await prepareStartupConfiguration(context, {
        extensions,
        confirmPlan: options.confirmPlan,
    });

    await opentofuState.bootstrap(context, {
        requestSecret: options.requestSecret,
    });

    await openbao.start(context);
    await openbao.initialize(context);
    await openbao.unseal(context, {
        requestSecret: options.requestSecret,
    });

    // API OpenBao и backend OpenTofu теперь доступны.
    await syncService(context, openbao, {
        extensions: extensions.get('openbao') ?? [],
        confirmPlan: options.confirmPlan,
    });

    await openbao.bootstrapPKI(context, {
        requestSecret: options.requestSecret,
    });

    await nginx.bootstrap(context);
    await authentik.bootstrap(context, {
        confirmPlan: options.confirmPlan,
    });

    await syncService(context, authentik, {
        extensions: extensions.get('authentik') ?? [],
        confirmPlan: options.confirmPlan,
    });

    await langfuse.bootstrap(context, {
        confirmPlan: options.confirmPlan,
    });
    await litellm.bootstrap(context, {
        confirmPlan: options.confirmPlan,
    });

    // После запуска сервисов проверяем весь набор ресурсов.
    await sync(context, options.consumers, options.confirmPlan);
}
```

Сигнатуры предварительные. Это пример части bootstrap, а не обязательный список сервисов и не окончательный порядок для всех потребителей. Подключённые сервисы и их зависимости определяются согласно [[product/infra/Оркестрация|оркестрации]].

## Подготовка конфигурации

`prepareStartupConfiguration` вызывает генераторы с полным набором расширений и проверяет файлы до публикации. Например, OpenBao нужны исходные настройки Raft, а Verdaccio — config.yaml.

При чистом развёртывании публикуются отсутствующие файлы, необходимые для запуска. Для существующей установки изменения действующих файлов проходят обычный процесс применения с подтверждением и резервированием при необходимости. Нельзя перезаписывать конфигурацию работающего сервиса только ради bootstrap.

`syncService` использует те же генерацию, сравнение, реакции и применение, что и общий [[product/infra/configuration/Управление конфигурацией|sync]]. Отличается область выполнения: ресурсы конкретного сервиса применяются сразу после готовности его API, если от них зависит запуск других сервисов.

Например, перед запуском Authentik необходимо создать его секреты в OpenBao. Перед настройкой OIDC-клиентов требуется запустить Authentik. Подготовить все планы OpenTofu до запуска всех сервисов невозможно.

## Начальные секреты и Root CA

| Данные | Первый запуск | Повторный запуск |
| --- | --- | --- |
| Стартовые секреты | Из Bitwarden через параметры и callbacks | Используются существующие значения |
| PostgreSQL для state | Создание базы | Использование существующей базы |
| OpenBao | Инициализация и unseal | Проверка и unseal при необходимости |
| Root CA | Импорт recovery-комплекта или создание нового корня при его отсутствии | Использование действующего корня |
| Сервисные секреты | Создание недостающих | Сохранение существующих |
| Сервисные сертификаты | Выпуск | Проверка и обновление при необходимости |

Для восстановления текущего Root CA используется зашифрованный комплект `secrets/pki/root-ca-recovery.pem` и парольная фраза. Перед импортом проверяется соответствие сертификата приватному ключу; после импорта — отпечаток активного корня. Замена существующего корня требует явного согласования.

Секреты не выводятся в лог и не записываются в вычисляемую конфигурацию.

## Проверка результата

- На пустом сервере bootstrap запускает сервисы и создаёт объявленные ресурсы.
- Повторный bootstrap сохраняет постоянные данные и credentials, если их изменение не требуется декларациями.
- После ошибки повторный запуск продолжает работу с имеющимся состоянием; reset не выполняется автоматически.
- Dagu не требуется для запуска самого bootstrap.

Конкретные операции и полный порядок запуска уточняются в спецификациях сервисов. Кластер, использующий публичные сервисы другого кластера, проверяет их доступность и необходимые ресурсы, но не развёртывает их локальные копии автоматически. Состав базовых сервисов определяется [[product/infra/clusters/Композиция кластера|композицией кластера]].
