import baseConfig from '@infra/node-package-rig/profiles/default/tsdown.config'
import { defineConfig } from 'tsdown/config'

export default defineConfig({
  ...baseConfig,
  dts: false,
  exports: false,
})
