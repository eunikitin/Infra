---
id: MIT-01
type: mitigation
status: draft
area: execution
---

# Многофазовая работа

## Компенсирующая мера

Разделение сложной задачи на последовательные этапы с самостоятельными целями и результатами.

## Описание

```mermaid
flowchart LR
    A["Исследование"] --> B["Планирование"]
    B --> C["Исполнение"]
    C --> D["Проверка"]
    D --> E["Интеграция"]

    classDef mitigation stroke:#39966D,stroke-width:2px;
    class A,B,C,D,E mitigation;
    linkStyle 0,1,2,3 stroke:#39966D,stroke-width:2px;
```

## Компенсируемая проблема

- [[product/problem-space/problems/PRB-01 Рост трудоёмкости делегирования|PRB-01 — Рост трудоёмкости делегирования]]

## Ограничения

Разделение работы на этапы само по себе не устраняет [[product/problem-space/problems/PRB-02 Отсутствие структурированного видения|PRB-02 — Отсутствие структурированного видения]].
