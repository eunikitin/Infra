import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { hash, readJson, git, within, projectFile } from './project.mjs';

export async function planHash(runDir) {
  const task = await readJson(path.join(runDir, 'task.json'));
  const sources = await readJson(path.join(runDir, 'sources.json'));
  const plan = await readJson(path.join(runDir, 'plan.json'));
  return hash({ task, sources: sources.map(({ path, sha256 }) => ({ path, sha256 })), plan });
}
export async function resultHash(runDir) {
  const manifest = await readJson(path.join(runDir, 'run.json'));
  const workspace = manifest.workspace;
  const names = (await git(workspace, ['ls-files', '--others', '--exclude-standard'])).split('\n').filter(Boolean);
  const untracked = [];
  for (const name of names) {
    const target = path.resolve(workspace, name);
    if (!within(workspace, target)) throw new Error('Untracked path escaped workspace');
    untracked.push([name, hash(await readFile(target))]);
  }
  return hash({ head: await git(workspace, ['rev-parse', 'HEAD']), diff: await git(workspace, ['diff', 'HEAD']), untracked,
    execution: await readJson(path.join(runDir, 'execution.json')) });
}
export async function assertPlanApproval(runDir, { checkSources = true } = {}) {
  const decision = await readJson(path.join(runDir, 'approval-plan.json'));
  if (decision.decision !== 'approve' || decision.artifact_sha256 !== await planHash(runDir)) throw new Error('No approval for this exact plan version');
  const manifest = await readJson(path.join(runDir, 'run.json'));
  const task = await readJson(path.join(runDir, 'task.json'));
  if (manifest.task_sha256 !== hash(task)) throw new Error('Task changed since the run started');
  if (checkSources) {
    for (const source of await readJson(path.join(runDir, 'sources.json'))) {
      const actual = await readFile(await projectFile(manifest.project_root, source.path), 'utf8');
      if (hash(actual) !== source.sha256) throw new Error(`Source changed since review: ${source.path}`);
    }
  }
  return decision;
}
export async function assertResultApproval(runDir) {
  const decision = await readJson(path.join(runDir, 'approval-result.json'));
  if (decision.decision !== 'accept' || decision.artifact_sha256 !== await resultHash(runDir)) throw new Error('No acceptance for this exact result version');
  return decision;
}
