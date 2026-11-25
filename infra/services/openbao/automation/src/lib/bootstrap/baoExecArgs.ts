import { join } from 'node:path'

export function baoExecArgs(rootDir: string, interactive: boolean, withToken: boolean, requestTimeout: number): string[] {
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
    '--env',
    `BAO_CLIENT_TIMEOUT=${requestTimeout}ms`,
    ...(withToken
      ? ['--env', 'BAO_TOKEN']
      : []),
    'openbao',
    'bao',
  ]
}
