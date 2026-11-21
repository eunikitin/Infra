import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:net';
import { chmod, copyFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const json = (value) => JSON.stringify(value);
const slash = (value) => value.replaceAll('\\', '/');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

export function daguEnv(root) {
  const home = path.resolve(root, '.local', 'dagu');
  const port = process.env.INFRA_DAGU_PORT || '8787';
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) throw new Error('INFRA_DAGU_PORT must be 1..65535');
  const temporary = {};
  if (process.platform === 'win32') {
    const candidates = process.env.INFRA_DAGU_TEMP
      ? [path.resolve(root, process.env.INFRA_DAGU_TEMP)]
      : [path.join(home, 'tmp'), ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Temp', `i-${sha256(path.resolve(root)).slice(0, 6)}`)] : [])];
    const temp = candidates.find((candidate) => Buffer.byteLength(candidate, 'utf8') <= 55);
    if (!temp) throw new Error('Dagu Windows control sockets need a short temp path; set INFRA_DAGU_TEMP to a writable directory shorter than 56 bytes');
    Object.assign(temporary, { TEMP: temp, TMP: temp, TMPDIR: temp });
  }
  return {
    ...process.env,
    // Dagu uses a Unix-domain control socket even on Windows. Agent-host TEMP
    // paths can exceed its socket address limit; keep temporary paths local.
    ...temporary,
    DAGU_HOME: home,
    DAGU_CONFIG: path.join(home, 'config.yaml'),
    DAGU_DAGS_DIR: path.join(home, 'dags'),
    DAGU_LOG_DIR: path.join(home, 'logs'),
    DAGU_DATA_DIR: path.join(home, 'data'),
    DAGU_HOST: '127.0.0.1',
    DAGU_PORT: port,
    DAGU_AUTH_MODE: 'none',
    DAGU_COORDINATOR_ENABLED: 'false',
    DAGU_PEER_HOST: '127.0.0.1',
  };
}

async function prepareHome(root) {
  const env = daguEnv(root);
  await Promise.all(['dags', 'logs', 'data', 'tmp'].map((dir) => mkdir(path.join(env.DAGU_HOME, dir), { recursive: true })));
  if (process.platform === 'win32') await mkdir(env.TEMP, { recursive: true });
  await writeFile(env.DAGU_CONFIG, `# Generated locally by Infra.\nhost: 127.0.0.1\nport: ${env.DAGU_PORT}\nauth:\n  mode: none\ncoordinator:\n  enabled: false\n`, 'utf8');
  return env;
}

export async function ensureDagu(root, { download = true } = {}) {
  const lock = JSON.parse(await readFile(path.join(root, 'tools.lock.json'), 'utf8')).dagu;
  const asset = lock.assets[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error(`Dagu ${lock.version}: unsupported platform ${process.platform}-${process.arch}`);
  const installDir = path.resolve(root, '.tools', 'dagu');
  const binary = path.join(installDir, process.platform === 'win32' ? 'dagu.exe' : 'dagu');
  const receiptPath = path.join(installDir, 'installed.json');
  await mkdir(installDir, { recursive: true });
  await prepareHome(root);
  let valid = false;
  try {
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    valid = receipt.version === lock.version && receipt.archiveSha256 === asset.sha256
      && receipt.binarySha256 === sha256(await readFile(binary));
  } catch { /* A clean checkout has no installed binary. */ }
  if (!valid) {
    if (!download) throw new Error('Dagu missing or checksum changed; run npm run bootstrap');
    const archive = path.join(installDir, asset.name);
    let data;
    try { data = await readFile(archive); } catch { /* Fetch below. */ }
    if (!data || sha256(data) !== asset.sha256) {
      const response = await fetch(`${lock.repository}/releases/download/v${lock.version}/${asset.name}`, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`Dagu download: HTTP ${response.status}`);
      data = Buffer.from(await response.arrayBuffer());
      if (sha256(data) !== asset.sha256) throw new Error('Dagu archive SHA256 does not match tools.lock.json');
      await writeFile(archive, data);
    }
    const extraction = path.join(installDir, `extract-${randomUUID()}`);
    await mkdir(extraction);
    try {
      const file = process.platform === 'win32' ? 'dagu.exe' : 'dagu';
      await execFileAsync('tar', ['-xzf', archive, '-C', extraction, file], { windowsHide: true });
      await copyFile(path.join(extraction, file), binary);
      if (process.platform !== 'win32') await chmod(binary, 0o755);
      await writeFile(receiptPath, `${json({ version: lock.version, archiveSha256: asset.sha256, binarySha256: sha256(await readFile(binary)) })}\n`, 'utf8');
    } finally {
      const relative = path.relative(installDir, extraction);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Unsafe Dagu extraction cleanup path');
      await rm(extraction, { recursive: true, force: true });
    }
  }
  const { stdout } = await execFileAsync(binary, ['version'], { windowsHide: true });
  if (stdout.trim() !== lock.version) throw new Error(`Expected Dagu ${lock.version}; got ${stdout.trim()}`);
  return binary;
}

export async function daguCommand(root, args, options = {}) {
  const binary = await ensureDagu(root, { download: false });
  return execFileAsync(binary, ['--context', 'local', ...args], {
    cwd: root, env: daguEnv(root), windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...options,
  });
}

// The committed workflow is portable. Only its per-run snapshot receives absolute runtime paths.
export async function writeWorkflow(root, runDir, { mode = 'plan', mock = false, name, maxRepairCycles = 2, runtimeRoot = root } = {}) {
  if (!['plan', 'full'].includes(mode)) throw new Error(`Unsupported workflow mode: ${mode}`);
  if (!Number.isInteger(maxRepairCycles) || maxRepairCycles < 0 || maxRepairCycles > 5) throw new Error('maxRepairCycles must be an integer from 0 to 5');
  const slug = path.basename(runDir).replace(/[^A-Za-z0-9_-]/g, '-');
  const workflowName = name || `infra-${slug.slice(0, 23)}-${sha256(path.resolve(runDir)).slice(0, 8)}`;
  if (!/^[A-Za-z0-9_-]{1,39}$/.test(workflowName)) throw new Error('Dagu workflow name must use 1..39 letters, digits, _ or -');
  const source = await readFile(path.join(root, 'workflows', 'phase.yaml'), 'utf8');
  const resultStart = source.indexOf('  # FULL_MODE_START');
  let workflow = mode === 'full' ? source : source.slice(0, resultStart);
  const attempts = (stage, commands) => {
    let text = '';
    for (let attempt = 1; attempt <= maxRepairCycles + 1; attempt += 1) {
      for (const command of commands) {
        text += `  - id: ${command.replaceAll('-', '_')}_${attempt}\n    action: exec\n    with:\n      command: __NODE__\n      args: [__STEP_SCRIPT__, "${command}", "--run", __RUN_DIR__]\n`;
        if (attempt > 1) text += `    preconditions:\n      - condition: "\${${stage.toUpperCase()}_READY_${attempt - 1}}"\n        expected: "false"\n    continue_on:\n      skipped: true\n`;
      }
      if (attempt <= maxRepairCycles) text += `  - id: ${stage}_ready_${attempt}\n    action: exec\n    with:\n      command: __NODE__\n      args: [__STEP_SCRIPT__, "${stage}-ready", "--run", __RUN_DIR__]\n    output: ${stage.toUpperCase()}_READY_${attempt}\n`;
    }
    return text.trimEnd();
  };
  workflow = workflow.replace('__PLAN_ATTEMPTS__', attempts('plan', ['plan', 'check-plan', 'review-text', 'review-plan', 'resolve-plan']));
  workflow = workflow.replace('__RESULT_ATTEMPTS__', attempts('result', ['execute', 'check-result', 'review-result', 'resolve-result']));
  const replacements = {
    __WORKFLOW_NAME__: json(workflowName),
    __ROOT__: json(slash(path.resolve(root))),
    __NODE__: json(slash(process.execPath)),
    __STEP_SCRIPT__: json(slash(path.resolve(runtimeRoot, 'scripts', 'step.mjs'))),
    __RUN_DIR__: json(slash(path.resolve(runDir))),
    __MOCK__: json(mock ? '1' : '0'),
  };
  for (const [key, value] of Object.entries(replacements)) workflow = workflow.replaceAll(key, value);
  await mkdir(runDir, { recursive: true });
  await prepareHome(root);
  const snapshotPath = path.join(runDir, 'workflow.yaml');
  const dagPath = path.join(daguEnv(root).DAGU_DAGS_DIR, `${workflowName}.yaml`);
  await writeFile(snapshotPath, workflow, { encoding: 'utf8', flag: 'wx' });
  await copyFile(snapshotPath, dagPath);
  return { name: workflowName, path: dagPath, snapshotPath };
}

export async function startRun(root, runDir, options = {}) {
  if (process.platform === 'win32') {
    throw new Error('Windows workflows are temporarily blocked: Dagu 2.27 creates visible child consoles. A verified hidden-process implementation is required before running workflows.');
  }
  const binary = await ensureDagu(root);
  const workflow = options.workflow || await writeWorkflow(root, runDir, options);
  await daguCommand(root, ['validate', workflow.path]);
  const runId = options.runId || path.basename(runDir);
  const logPath = path.join(runDir, 'dagu-start.log');
  const log = await open(logPath, 'a');
  const child = spawn(binary, ['--context', 'local', 'start', '--run-id', runId, workflow.path], {
    cwd: root, env: daguEnv(root), detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
  });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  await log.close();
  return { ...workflow, runId, pid: child.pid, logPath };
}

export async function startServer(root) {
  if (process.platform === 'win32') {
    throw new Error('Windows Dagu scheduler is temporarily blocked to prevent visible child consoles. No background processes were started.');
  }
  const binary = await ensureDagu(root);
  const env = daguEnv(root);
  const url = `http://127.0.0.1:${env.DAGU_PORT}`;
  const pidPath = path.join(env.DAGU_HOME, 'server.json');
  try {
    const saved = JSON.parse(await readFile(pidPath, 'utf8'));
    if (saved.root === path.resolve(root) && saved.url === url) {
      process.kill(saved.pid, 0);
      const response = await fetch(`${url}/api/v1/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return { ...saved, reused: true };
    }
  } catch { /* No healthy server recorded for this checkout. */ }
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error) => reject(new Error(`Dagu cannot bind ${url}: ${error.code}. Choose another INFRA_DAGU_PORT.`)));
    probe.listen(Number(env.DAGU_PORT), '127.0.0.1', () => probe.close(resolve));
  });
  const logPath = path.join(env.DAGU_HOME, 'server.log');
  const log = await open(logPath, 'a');
  const child = spawn(binary, ['--context', 'local', 'start-all', '--host', '127.0.0.1', '--port', env.DAGU_PORT], {
    cwd: root, env, detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
  });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  await log.close();
  const info = { pid: child.pid, url, root: path.resolve(root), logPath };
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      process.kill(child.pid, 0);
      const response = await fetch(`${url}/api/v1/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) {
        await writeFile(pidPath, `${JSON.stringify(info, null, 2)}\n`, 'utf8');
        return { ...info, reused: false };
      }
    } catch { /* Server is starting. */ }
    await delay(250);
  }
  throw new Error(`Dagu server did not become healthy at ${url}. See ${logPath}`);
}

export async function getRunStatus(root, name, runId) {
  const { stdout } = await daguCommand(root, ['status', '--run-id', runId, name]);
  return stdout;
}
