import baseConfig from '@infra/node-package-rig/profiles/default/tsdown.config'
import { mergeConfig } from 'tsdown/config'

export default mergeConfig(baseConfig, {
  entry: {
    declarations: 'src/declarations/scope.ts',
  },
})
