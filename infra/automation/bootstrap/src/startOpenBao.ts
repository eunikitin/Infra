import process from 'node:process'
import { getVaultSealStatus, initializeVault, prepareRaftDataDir, unsealVault } from '@infra/service-openbao'
import { promptSecret } from './helpers/promptSecret'
import { startComposeService } from './helpers/startComposeService'

export async function startOpenBao(rootDir: string, getEnvironmentVariable: (name: string) => string | undefined): ReturnType<typeof initializeVault> {
  await prepareRaftDataDir(rootDir)
  await startComposeService({ rootDir }, 'openbao')
  const openBao = await initializeVault(rootDir)
  const seal = await getVaultSealStatus(rootDir)

  if (!seal.initialized) {
    throw new Error('OpenBao initialization could not be confirmed.')
  }

  if (openBao === 'initialized') {
    process.stderr.write('OpenBao initialized. Keys saved to secrets/openbao/keys.txt under the Infra root.\n')
  }

  if (seal.sealed) {
    const environmentKeys = Array.from({ length: seal.threshold }, (_, index) => getEnvironmentVariable(`OPENBAO_UNSEAL_KEY_${index + 1}`))
    // On resumption, any of the configured shares may already have been accepted.
    const inputs = seal.progress > 0
      ? environmentKeys.filter(Boolean)
      : environmentKeys
    const count = Math.max(seal.threshold - seal.progress, inputs.length)
    const keys: string[] = []
    for (let number = 1; number <= count; number++) {
      const key = await promptSecret({
        message: `OpenBao unseal key ${number} of ${count}`,
        validate: (value) => {
          const share = value?.trim()
          if (!share || /\s/.test(share) || share.includes('\0')) {
            return 'Enter one OpenBao unseal key.'
          }
          if (keys.includes(share)) {
            return 'Enter a different OpenBao unseal key.'
          }
        },
      }, inputs[number - 1])
      keys.push(key.trim())
    }
    await unsealVault(rootDir, keys)
  }
  return openBao
}
