import baseConfig from '@infra/node-package-rig/profiles/default/tsdown.config'
import { defineConfig } from 'tsdown/config'

export default defineConfig({
  ...baseConfig,
  deps: {
    alwaysBundle: ['@infra/hosts', 'commander', 'proper-lockfile', 'smol-toml'],
  },
  dts: false,
  exports: false,
})
