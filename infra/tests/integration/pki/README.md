# Интеграционные проверки PKI

[test.sh](./test.sh) проверяет рабочие сценарии [step-ca](../../../services/step-ca/README.md) в одноразовом Docker-контейнере. Он не входит в образ сервиса: каталог тестов монтируется только при проверке. Канонический [шаблон сертификата](../../../environment/step-ca/templates/server.tpl) подключается только для чтения как `/config/server.tpl`. Состояние CA и сертификаты создаются внутри временного контейнера; рабочие данные `data/pki` не используются.

Запуск из корня репозитория:

```powershell
docker build -t infra-pki:local infra/services/step-ca
docker run --rm --network none --user root --add-host pki-ca:127.0.0.1 --entrypoint /bin/bash --mount type=bind,src=F:\infra\infra\hosts.example,dst=/config/hosts,readonly --mount type=bind,src=F:\infra\infra\environment\step-ca\templates\server.tpl,dst=/config/server.tpl,readonly --mount type=bind,src=F:\infra\infra\tests\integration\pki,dst=/tests,readonly infra-pki:local /tests/test.sh
```

Проверяются неизменность корня при повторном запуске, отказ при неполном состоянии, права приватных файлов, экспорт DER, полный набор SAN, ограничения выдачи, серверное назначение, обновление ключа и сертификата, восстановление истёкшего сертификата и сохранение последней рабочей пары при недоступном CA.
