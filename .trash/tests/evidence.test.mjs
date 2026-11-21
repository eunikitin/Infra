import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planHash, resultHash, assertPlanApproval, assertResultApproval } from '../lib/evidence.mjs';
import { git, hash, writeJson } from '../lib/project.mjs';

async function fixture(t, { withGit = false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'infra evidence test '));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const project = path.join(directory, 'project');
  const runDir = path.join(directory, 'run');
  await fs.mkdir(project, { recursive: true });
  await fs.mkdir(runDir, { recursive: true });
  const source = '# Original source\n';
  await fs.writeFile(path.join(project, 'source.md'), source);
  const task = { id: 'approval-test', goal: 'Preserve the approved goal', sources: ['source.md'] };
  await writeJson(path.join(runDir, 'task.json'), task);
  await writeJson(path.join(runDir, 'sources.json'), [{ path: 'source.md', content: source, sha256: hash(source) }]);
  await writeJson(path.join(runDir, 'plan.json'), { summary: 'An approved implementation plan', steps: [{ id: 'S1', description: 'Do the approved change' }] });
  const manifest = { id: 'approval-test', project_root: project, workspace: project, mock: false, mode: 'full', task_sha256: hash(task) };
  if (withGit) {
    await git(project, ['init', '--initial-branch=main']);
    await git(project, ['-c', 'user.name=Infra Test', '-c', 'user.email=infra-test@example.invalid', 'add', 'source.md']);
    await git(project, ['-c', 'user.name=Infra Test', '-c', 'user.email=infra-test@example.invalid', 'commit', '-m', 'Fixture baseline']);
    manifest.base_sha = await git(project, ['rev-parse', 'HEAD']);
  }
  await writeJson(path.join(runDir, 'run.json'), manifest);
  await writeJson(path.join(runDir, 'execution.json'), { summary: 'Observed result', changed_files: [], checks: [], limitations: [], needs_replan: false });
  return { directory, project, runDir, task };
}

async function approvePlan(runDir, extra = {}) {
  await writeJson(path.join(runDir, 'approval-plan.json'), { decision: 'approve', artifact_sha256: await planHash(runDir), ...extra });
}

async function approveResult(runDir, extra = {}) {
  await writeJson(path.join(runDir, 'approval-result.json'), { decision: 'accept', artifact_sha256: await resultHash(runDir), ...extra });
}

test('plan approval rejects a missing decision and accepts the exact saved artifact', async (t) => {
  const { runDir } = await fixture(t);
  await assert.rejects(assertPlanApproval(runDir));
  await approvePlan(runDir);
  await assert.doesNotReject(assertPlanApproval(runDir));
});

test('plan editing after approval invalidates the decision', async (t) => {
  const { runDir } = await fixture(t);
  await approvePlan(runDir);
  await writeJson(path.join(runDir, 'plan.json'), { summary: 'A different plan', steps: [] });
  await assert.rejects(assertPlanApproval(runDir));
});

test('current source changes invalidate approval even when saved plan and snapshot are unchanged', async (t) => {
  const { project, runDir } = await fixture(t);
  await approvePlan(runDir);
  await fs.writeFile(path.join(project, 'source.md'), '# Source changed after the human decision\n');
  await assert.rejects(assertPlanApproval(runDir));
  // Explicitly opting out is needed only for rechecking immutable plan evidence later.
  await assert.doesNotReject(assertPlanApproval(runDir, { checkSources: false }));
});

test('task tampering cannot be legitimized by approving a freshly recomputed plan hash', async (t) => {
  const { runDir, task } = await fixture(t);
  await writeJson(path.join(runDir, 'task.json'), { ...task, goal: 'Changed without creating a new run' });
  await approvePlan(runDir);
  await assert.rejects(assertPlanApproval(runDir));
});

test('a rejection or failed delivery does not authorize plan execution', async (t) => {
  const { runDir } = await fixture(t);
  for (const decision of ['reject', 'failed-to-deliver', 'accept']) {
    await approvePlan(runDir, { decision });
    await assert.rejects(assertPlanApproval(runDir));
  }
});

test('result approval binds observed execution and tracked workspace diff', async (t) => {
  const { project, runDir } = await fixture(t, { withGit: true });
  await approvePlan(runDir);
  await assert.rejects(assertResultApproval(runDir));
  await approveResult(runDir);
  await assert.doesNotReject(assertResultApproval(runDir));
  await fs.writeFile(path.join(project, 'source.md'), '# Changed after acceptance\n');
  await assert.rejects(assertResultApproval(runDir));
});

test('untracked content and execution-record edits invalidate result acceptance', async (t) => {
  const { project, runDir } = await fixture(t, { withGit: true });
  await approvePlan(runDir);
  await fs.writeFile(path.join(project, 'new.txt'), 'first content');
  await approveResult(runDir);
  await assert.doesNotReject(assertResultApproval(runDir));
  await fs.writeFile(path.join(project, 'new.txt'), 'tampered content');
  await assert.rejects(assertResultApproval(runDir));
  await approveResult(runDir);
  await writeJson(path.join(runDir, 'execution.json'), { summary: 'Tampered execution', changed_files: [], checks: [], limitations: [], needs_replan: false });
  await assert.rejects(assertResultApproval(runDir));
});
