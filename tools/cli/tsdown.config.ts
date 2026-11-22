import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
  ],
  deps: {
    alwaysBundle: [
      '@infra/core',
      '@infra/operation-bootstrap',
      '@infra/operation-runner',
      '@infra/service-opentofu-state',
    ],
  },
  dts: false,
  publint: true,
})
