import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
  ],
  deps: {
    alwaysBundle: [
      '@infra/core',
      '@infra/env-openbao',
      '@infra/hosts',
      '@infra/opentofu',
      '@infra/operation-bootstrap',
      '@infra/operation-reset',
      '@infra/operation-runner',
      '@infra/service-authentik',
      '@infra/service-dagu',
      '@infra/service-langfuse',
      '@infra/service-nginx',
      '@infra/service-openbao',
      '@infra/service-opentofu-state',
      'proper-lockfile',
    ],
  },
  dts: false,
  publint: true,
})
