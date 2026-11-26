import type { OperationContext } from '@infra/core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'

export interface ChatGptAuthDeployment {
  name: string
  authFile: string
  order?: number
  accountId?: string
  plans?: readonly string[]
}

const authDirectory = '/auth'
const authFilePattern = /^\/auth\/([a-z0-9][a-z0-9_-]*)\/auth\.json$/

// LiteLLM owns OAuth and refresh. Publish a session only after checking the
// file it wrote and the identity it authenticated.
const authorize = `
import json, logging, os, signal, stat, sys, threading
from pathlib import Path
from tempfile import TemporaryDirectory

logging.disable(logging.CRITICAL)

def cancel_on_disconnect():
    os.read(0, 1)
    os.kill(os.getpid(), signal.SIGINT)

def snapshot(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600 or info.st_uid != os.getuid():
        sys.exit(10)
    return (info.st_ino, info.st_size, info.st_mtime_ns)

def verify(auth, record, account, plans, others):
    account_id = auth.read_account_id()
    if not account_id or (account and account != account_id):
        sys.exit(12)
    if plans:
        claims = [decode_jwt_claims(record.get(field) or "").get(OPENAI_AUTH_CLAIM_KEY) for field in ("id_token", "access_token")]
        plan = next((claim.get("chatgpt_plan_type") for claim in claims if isinstance(claim, dict) and claim.get("chatgpt_plan_type")), None)
        if plan not in plans:
            sys.exit(12)
    if any(Authenticator(auth_file=other).read_account_id() == account_id for other in others):
        sys.exit(13)

try:
    signal.signal(signal.SIGINT, signal.default_int_handler)
    threading.Thread(target=cancel_on_disconnect, daemon=True).start()
    from litellm.llms.chatgpt.authenticator import Authenticator
    from litellm.llms.chatgpt.common_utils import decode_jwt_claims, OPENAI_AUTH_CLAIM_KEY
    config = json.loads(sys.argv[1])
    os.umask(0o077)
    path = Path(config["authFile"])
    path.parent.mkdir(mode=0o700, exist_ok=True)
    directory = path.parent.lstat()
    if not stat.S_ISDIR(directory.st_mode) or stat.S_IMODE(directory.st_mode) != 0o700 or directory.st_uid != os.getuid():
        sys.exit(10)
    original = snapshot(path)
    account = config.get("accountId")
    plans = config.get("plans")
    others = config["others"]
    if original:
        current = Authenticator(auth_file=str(path))
        existing = current.read_account_id()
        if account and existing and account != existing:
            sys.exit(12)
        account = account or existing
        if not config["reauthorize"]:
            try:
                record = json.loads(path.read_bytes())
            except ValueError:
                sys.exit(11)
            if not isinstance(record, dict) or not any(isinstance(record.get(field), str) and record[field] for field in ("access_token", "refresh_token")):
                sys.exit(11)
            verify(current, record, account, plans, others)
            sys.exit(0)

    with TemporaryDirectory(prefix=".device-", dir=path.parent) as staging:
        candidate = Path(staging) / "auth.json"
        native = Authenticator(auth_file=str(candidate))
        token = native.get_access_token()
        if snapshot(candidate) is None:
            sys.exit(11)
        record = json.loads(candidate.read_bytes())
        if record.get("access_token") != token or not record.get("refresh_token"):
            sys.exit(11)
        verify(native, record, account, plans, others)
        if snapshot(path) != original:
            sys.exit(14)
        os.replace(candidate, path)
except KeyboardInterrupt:
    sys.exit(130)
except Exception:
    sys.exit(15)
`

async function runLiteLlmCommand(
  { rootDir }: OperationContext,
  args: string[],
  { root = false, interactive = false } = {},
): Promise<number | null> {
  const child = spawn('docker', [
    'compose',
    '-f',
    join(rootDir, 'infra/compose/compose.yaml'),
    'exec',
    '-T',
    ...(root
      ? ['--user', '0:0']
      : []),
    'litellm',
    ...args,
  ], {
    cwd: rootDir,
    windowsHide: true,
    stdio: [
      interactive ? 'pipe' : 'ignore',
      interactive ? 'inherit' : 'ignore',
      'ignore',
    ],
  })
  // Keep the exec connection open until the worker finishes or bootstrap is cancelled.
  // Closing its input interrupts Python so it can clean up before flock exits.
  let cancelled = false
  const cancel = (): void => {
    cancelled = true
    child.stdin?.end()
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  if (interactive) {
    child.stdin?.on('error', () => {})
    for (const signal of signals) {
      process.on(signal, cancel)
    }
  }
  try {
    const [code] = await once(child, 'close').catch(() => [null])
    if (cancelled) {
      return 130
    }
    return typeof code === 'number'
      ? code
      : null
  }
  finally {
    for (const signal of signals) {
      process.off(signal, cancel)
    }
  }
}

function collectAccounts(deployments: readonly ChatGptAuthDeployment[]): Map<string, ChatGptAuthDeployment> {
  const accounts = new Map<string, ChatGptAuthDeployment>()
  for (const deployment of deployments.toSorted((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
    const slug = authFilePattern.exec(deployment.authFile)?.[1]
    if (!slug) {
      throw new Error('ChatGPT auth files must use /auth/<account>/auth.json.')
    }
    const previous = accounts.get(slug)
    if (previous && (previous.accountId !== deployment.accountId
      || JSON.stringify(previous.plans?.toSorted()) !== JSON.stringify(deployment.plans?.toSorted()))) {
      throw new Error(`ChatGPT account ${slug} has conflicting identity requirements.`)
    }
    if (!previous) {
      accounts.set(slug, deployment)
    }
  }
  return accounts
}

export async function authorizeChatGptAccounts(
  context: OperationContext,
  deployments: readonly ChatGptAuthDeployment[],
  { reauthorize }: { reauthorize?: string } = {},
): Promise<boolean> {
  const accounts = collectAccounts(deployments)
  if (reauthorize !== undefined && !accounts.has(reauthorize)) {
    throw new Error('The ChatGPT account selected for reauthorization is not configured.')
  }
  if (accounts.size === 0) {
    return true
  }

  if (await runLiteLlmCommand(context, ['mountpoint', '-q', authDirectory]) !== 0) {
    throw new Error('The running LiteLLM container does not have the persistent /auth mount.')
  }
  const prepared = await runLiteLlmCommand(context, [
    'install',
    '-d',
    '-o',
    '65532',
    '-g',
    '65532',
    '-m',
    '0700',
    authDirectory,
  ], { root: true })
  if (prepared !== 0) {
    throw new Error('Could not secure the LiteLLM /auth volume.')
  }

  const failures: Partial<Record<number, string>> = {
    1: 'could not acquire the authorization lock. Check for another bootstrap.',
    10: 'the OAuth file or account directory has unexpected ownership or permissions.',
    11: 'the OAuth session is incomplete or could not be saved.',
    12: 'the chosen ChatGPT account or subscription does not match the configured identity.',
    13: 'this ChatGPT account is already in use by a different OAuth file.',
    14: 'the session changed during authorization. Retry bootstrap.',
  }
  for (const [slug, deployment] of accounts) {
    process.stderr.write(`Checking ChatGPT authorization for ${slug}.\n`)
    const parameters = {
      ...deployment,
      reauthorize: slug === reauthorize,
      others: [
        ...accounts.values(),
      ].map(account => account.authFile).filter(path => path !== deployment.authFile),
    }
    const code = await runLiteLlmCommand(context, [
      'flock',
      '-n',
      authDirectory,
      'python',
      '-u',
      '-c',
      authorize,
      JSON.stringify(parameters),
    ], { interactive: true })
    if (code === 130) {
      return false
    }
    if (code !== 0) {
      const detail = failures[code ?? -1] ?? 'device authorization could not be completed. Verify that device sign-in is enabled and try again.'
      throw new Error(`ChatGPT authorization for ${slug} failed. ${detail}`)
    }
  }
  return true
}
