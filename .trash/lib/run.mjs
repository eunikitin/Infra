import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, copyFile, writeFile } from 'node:fs/promises';
import Ajv from 'ajv';
import { ROOT, readJson, writeJson, hash, exists, git, within, snapshotSources } from './project.mjs';
import { ensureDagu, startServer, startRun, getRunStatus, daguCommand } from './dagu.mjs';
import { planHash, resultHash } from './evidence.mjs';

export async function validateTask(root, task) {
  const validate = new Ajv({ allErrors: true }).compile(await readJson(path.join(root, 'schemas', 'task.schema.json')));
  if (!validate(task)) throw new Error(`Invalid task: ${new Ajv().errorsText(validate.errors)}`);
  const ids = task.acceptance_criteria.map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new Error('Acceptance criterion IDs must be unique');
  if (new Set(task.checks.map(item => item.id)).size !== task.checks.length) throw new Error('Check IDs must be unique');
  for (const relative of [...task.allowed_paths, ...task.sources]) {
    const normalized = relative.replaceAll('\\', '/');
    if (path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative) || !within(root, path.resolve(root, relative)) || normalized.split('/').some(part => ['.git', '.local', '.tools', 'node_modules'].includes(part))) throw new Error(`Invalid task path: ${relative}`);
  }
  return task;
}
async function snapshotRuntime(root, target) {
  await mkdir(target, { recursive: true });
  async function copy(relative) {
    for (const item of await readdir(path.join(root, relative), { withFileTypes: true })) {
      if (item.isSymbolicLink()) throw new Error(`Runtime symlinks unsupported: ${relative}/${item.name}`);
      const next = path.join(relative, item.name);
      if (item.isDirectory()) { await mkdir(path.join(target, next), { recursive: true }); await copy(next); }
      else if (item.isFile()) { await mkdir(path.dirname(path.join(target, next)), { recursive: true }); await copyFile(path.join(root, next), path.join(target, next)); }
    }
  }
  for (const relative of ['lib', 'scripts', 'schemas', 'roles', 'workflows']) { await mkdir(path.join(target, relative), { recursive: true }); await copy(relative); }
  for (const name of ['package.json', 'package-lock.json', '.markdownlint-cli2.jsonc', '.vale.ini']) if (await exists(path.join(root, name))) await copyFile(path.join(root, name), path.join(target, name));
}
export function runDirectory(root, id) {
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Expected a run ID printed by npm run plan/phase');
  return path.join(root, '.local', 'runs', id);
}
export async function newRun(root, taskFile, { mode = 'plan', mock = false } = {}) {
  const task = await validateTask(root, await readJson(path.resolve(root, taskFile)));
  if (mode === 'full' && task.checks.length === 0) throw new Error('Execution requires at least one observable task.checks command');
  const baseSha = await git(root, ['rev-parse', 'HEAD']);
  const sources = await snapshotSources(root, task);
  const id = `${new Date().toISOString().replace(/[-:.]/g, '').replace('Z', '')}-${task.id}-${randomUUID().slice(0, 6)}`;
  const runDir = runDirectory(root, id);
  await mkdir(runDir, { recursive: true });
  const runtimeRoot = path.join(runDir, 'runtime');
  await snapshotRuntime(root, runtimeRoot);
  let workspace;
  if (mode === 'full') {
    workspace = path.join(runDir, 'workspace');
    await git(root, ['worktree', 'add', '--detach', workspace, baseSha]);
  }
  const manifest = { id, created_at: new Date().toISOString(), task_id: task.id, task_sha256: hash(task),
    project_root: path.resolve(root), runtime_root: runtimeRoot, base_sha: baseSha,
    mode, mock, model: process.env.INFRA_CODEX_MODEL || null, workspace: workspace || null,
    runtime_lock_sha256: hash(await readFile(path.join(root, 'package-lock.json'), 'utf8')) };
  await writeJson(path.join(runDir, 'task.json'), task);
  await writeJson(path.join(runDir, 'sources.json'), sources);
  await writeJson(path.join(runDir, 'run.json'), manifest);
  await ensureDagu(root);
  const server = await startServer(root);
  const launched = await startRun(root, runDir, { mode, mock, runId: id, runtimeRoot, maxRepairCycles: task.limits.max_repair_cycles });
  await writeJson(path.join(runDir, 'dagu.json'), { ...launched, url: server.url });
  return { id, runDir, url: server.url, mock, mode, ...launched };
}
export async function statusRun(root, id) {
  const runDir = runDirectory(root, id);
  const manifest = await readJson(path.join(runDir, 'run.json'));
  const dagu = await readJson(path.join(runDir, 'dagu.json'));
  let status;
  try { status = await getRunStatus(root, dagu.name, id); }
  catch (error) { status = `Status unavailable: ${error.message}`; }
  return { manifest, dagu, runDir, status,
    plan: await exists(path.join(runDir, 'plan-state.json')) ? await readJson(path.join(runDir, 'plan-state.json')) : null,
    result: await exists(path.join(runDir, 'result-state.json')) ? await readJson(path.join(runDir, 'result-state.json')) : null,
    failure: await exists(path.join(runDir, 'failure.json')) ? await readJson(path.join(runDir, 'failure.json')) : null };
}
export async function decide(root, id, decision, feedback = '') {
  const state = await statusRun(root, id);
  const stage = decision === 'accept' ? 'result' : 'plan';
  const step = stage === 'result' ? 'human_verify' : 'human_check';
  const artifact = stage === 'result' ? state.result : state.plan;
  if (!artifact?.ready) throw new Error('There is no verified artifact ready for this decision');
  // Check the real engine state; an editable local JSON field cannot release a gate.
  const statusText = typeof state.status === 'string' ? state.status : JSON.stringify(state.status);
  if (!new RegExp(`${step}[^\\n]*(?:waiting|Waiting)|(?:waiting|Waiting)[^\\n]*${step}`, 'i').test(statusText)) {
    throw new Error(`Run is not waiting at ${step}. Use npm run infra -- status ${id}`);
  }
  if (!['approve', 'accept'].includes(decision)) throw new Error('Supported decisions: approve or accept');
  // Re-run the hashing query through the same runtime used by the workflow.
  const expected = await readJson(path.join(state.runDir, `${stage}-state.json`));
  const actualHash = stage === 'plan' ? await planHash(state.runDir) : await resultHash(state.runDir);
  if (actualHash !== expected.artifact_sha256) throw new Error('Artifact changed after review; start a new review before approval');
  const record = { decision, artifact_sha256: actualHash, at: new Date().toISOString(),
    actor: os.userInfo().username, feedback, mock: state.manifest.mock };
  const target = path.join(state.runDir, `approval-${stage}.json`);
  if (await exists(target)) throw new Error('This gate already has a recorded decision');
  await writeJson(target, record);
  try {
    await startServer(root);
    await daguCommand(root, ['human-task', 'complete', '--run-id', id, '--step', step, state.dagu.name]);
  } catch (error) {
    await writeJson(target, { ...record, decision: 'failed-to-deliver', error: error.message });
    throw error;
  }
  return { runDir: state.runDir, decision, step };
}

export async function returnFeedback(root, id, feedback) {
  if (!feedback?.trim()) throw new Error('Feedback must be nonempty');
  const state = await statusRun(root, id);
  const text = typeof state.status === 'string' ? state.status : JSON.stringify(state.status);
  const match = /(?:human_check|human_verify)[^\n]*\[waiting\]/i.exec(text);
  if (!match) throw new Error('Run is not waiting for a human decision');
  const step = match[0].startsWith('human_verify') ? 'human_verify' : 'human_check';
  await writeJson(path.join(state.runDir, 'human-feedback.json'), { feedback, at: new Date().toISOString(), actor: os.userInfo().username });
  await startServer(root);
  await daguCommand(root, ['human-task', 'push-back', '--run-id', id, '--step', step, '--inputs-json', JSON.stringify({ feedback }), state.dagu.name]);
  return { step, runDir: state.runDir };
}

export async function latestRun(root = ROOT) {
  const folder = path.join(root, '.local', 'runs');
  if (!await exists(folder)) return null;
  const entries = (await readdir(folder, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort();
  return entries.at(-1) ?? null;
}
