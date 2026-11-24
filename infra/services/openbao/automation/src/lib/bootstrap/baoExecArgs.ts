import { join } from 'node:path'

export function baoExecArgs(rootDir: string, interactive = false): string[] {
  return [
    'compose',
    '-f',
    join(rootDir, 'infra/compose/compose.yaml'),
    'exec',
    '--no-tty',
    `--interactive=${interactive}`,
    '--env',
    'BAO_ADDR=http://127.0.0.1:8200',
    '--env',
    'BAO_MAX_RETRIES=0',
    'openbao',
    'bao',
  ]
}
