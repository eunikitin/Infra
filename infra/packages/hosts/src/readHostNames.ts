import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'

export async function readHostNames(hostsPath: string): Promise<string[]> {
  const contents = await readFile(hostsPath, 'utf8')
  const hostNames: string[] = []
  for (const [index, rawLine] of contents.split(/\r?\n/).entries()) {
    const line = rawLine.split('#', 1)[0].trim()
    if (!line) {
      continue
    }
    const [address, ...aliases] = line.split(/\s+/)
    if (!isIP(address) || !aliases.length) {
      throw new Error(`Expected an IP address and host names at ${hostsPath}:${index + 1}.`)
    }
    hostNames.push(...aliases)
  }
  return Array.from(new Set(hostNames)).sort()
}
