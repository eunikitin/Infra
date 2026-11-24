import { promptSecret } from './promptSecret'

export async function getOpenTofuApiToken(environmentToken: string | undefined, service: string): Promise<string> {
  return (await promptSecret({
    message: `${service} API token for OpenTofu`,
    validate: value => value?.trim() && !/\s/.test(value.trim())
      ? undefined
      : `Enter a valid ${service} API token.`,
  }, environmentToken?.trim())).trim()
}
