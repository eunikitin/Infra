# Declaration API

Declaration API — публичные типизированные функции и методы сервиса, создающие объекты по контракту [[product/infra/extensions/Расширение|ServiceExtension]]. Вызов не изменяет фактическое состояние сервиса.

## Функции декларации

Каждый сервис определяет собственные функции, типы их параметров и возвращаемых деклараций. Публичные функции Declaration API имеют явно указанный возвращаемый тип, соответствующий ServiceExtension.

```typescript
interface ScopeConfig {
    readonly name: string;
}

export interface ScopeExtension extends ServiceExtension<ScopeConfig> {
    readonly type: 'scope';
}

export function scope(config: ScopeConfig, name = 'verdaccio'): ScopeExtension {
    return {
        name,
        type: 'scope',
        config,
    };
}
```

Стандартное имя получателя можно переопределить при создании декларации, например `scope(config, 'verdaccio.management')`. Привязка определяется при инициализации потребителя согласно [[product/infra/clusters/Адресация|адресации]].

## Иерархический интерфейс

Декларация может предоставлять методы создания связанных ресурсов. Метод переносит необходимые параметры родительского ресурса в конфигурацию новой декларации.

```typescript
const namespace = openbao.namespace({ path: 'fatemystery' });
const kv = namespace.secretsEngine({ path: 'kv', type: 'kv' });
const credentials = kv.secret({
    path: 'postgres',
    fields: { password: openbao.generatePassword({ length: 32 }) },
});
```

Результат каждого вызова — отдельный объект. Ниже показаны декларативные части всех трёх объектов, без вспомогательных методов:

```typescript
// Результат openbao.namespace(...)
const namespace = {
    name: 'openbao',
    type: 'namespace',
    config: {
        path: 'fatemystery',
    },
};

// Результат namespace.secretsEngine(...)
const kv = {
    name: 'openbao',
    type: 'secretsEngine',
    config: {
        namespace: 'fatemystery',
        path: 'kv',
        type: 'kv',
    },
};

// Результат kv.secret(...)
const credentials = {
    name: 'openbao',
    type: 'secret',
    config: {
        namespace: 'fatemystery',
        engine: 'kv',
        path: 'postgres',
        fields: { password: openbao.generatePassword({ length: 32 }) },
    },
};
```

При создании `kv` путь namespace переносится в `config.namespace`. При создании `credentials` переносятся namespace и путь secrets engine. Дочерние декларации наследуют также адрес экземпляра сервиса из родительской декларации. Родительские декларации остаются неизменными.

В данном примере источник явно передаёт `extensions: [namespace, kv, credentials]`. Если родительский ресурс уже существует, его не требуется объявлять повторно; сервис проверяет необходимые зависимости.

## Ограничения

- Иерархический интерфейс — средство формирования плоских деклараций, а не механизм регистрации или исполнения. Инварианты объектов определены в [[product/infra/extensions/Расширение|контракте расширения]].
- Декларативные модули не зависят от runtime-операций. Фактические значения секретов не включаются в декларации.
- Получение фактических значений относится к [[product/infra/services/Resolve API|Resolve API]], изменение состояния — к [[product/infra/services/Operations API|Operations API]].

Примеры иллюстрируют форму API; конкретные функции и типы определяются спецификациями сервисов.
