# @infra/core

Общий пакет Infra с пустой точкой экспорта в [src/index.ts](./src/index.ts).

Основан на [antfu/starter-ts](https://github.com/antfu/starter-ts/tree/12d7ca9dc6a13e5bfb19e57a2a923232f94c185a).

Из корня workspace:

```sh
pnpm --filter @infra/core build
pnpm --filter @infra/core typecheck
pnpm --filter @infra/core lint
```
