import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTask } from '../lib/run.mjs';

const runtimeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function validTask() {
  return {
    id: 'contract-test', goal: 'Add an observable document check', sources: ['product/Stack.md'], constraints: [],
    acceptance_criteria: [{ id: 'AC1', description: 'A broken link is detected' }],
    allowed_paths: ['lib/', 'tests/'], checks: [{ id: 'tests', command: 'node', args: ['--test'] }],
    limits: { max_repair_cycles: 2, agent_timeout_seconds: 60 },
  };
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infra task validation '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'schemas'), { recursive: true });
  await fs.copyFile(path.join(runtimeRoot, 'schemas', 'task.schema.json'), path.join(root, 'schemas', 'task.schema.json'));
  return root;
}

test('valid structured task is accepted without executing commands', async (t) => {
  const root = await fixture(t);
  const task = validTask();
  assert.deepEqual(await validateTask(root, task), task);
});

test('duplicate acceptance and command identifiers are rejected', async (t) => {
  const root = await fixture(t);
  const criteria = validTask();
  criteria.acceptance_criteria.push({ id: 'AC1', description: 'A distinct but duplicate identifier' });
  await assert.rejects(validateTask(root, criteria), /unique|duplicate/i);
  const checks = validTask();
  checks.checks.push({ id: 'tests', command: 'another-command', args: [] });
  await assert.rejects(validateTask(root, checks), /unique|duplicate/i);
});

test('project paths reject parent traversal and POSIX, drive-letter and UNC absolute paths', async (t) => {
  const root = await fixture(t);
  const invalid = ['../outside.md', '..\\outside.md', 'lib/../../outside.md', '/outside.md', 'C:/outside.md', 'C:\\outside.md', 'C:outside.md', '\\\\server\\share\\outside.md'];
  for (const relative of invalid) {
    for (const field of ['sources', 'allowed_paths']) {
      const task = validTask();
      task[field] = [relative];
      await assert.rejects(validateTask(root, task), `Expected ${field} path ${JSON.stringify(relative)} to be rejected`);
    }
  }
});

test('tasks cannot write or use internal Git, run-state, executable or dependency directories', async (t) => {
  const root = await fixture(t);
  for (const relative of ['.git/config', '.GIT/config', '.local/runs/state.json', '.Local/runs/state.json', '.tools/dagu/dagu.exe', '.TOOLS/dagu/dagu.exe', 'node_modules/package/index.js', 'Node_Modules/package/index.js', 'lib/../.git/config', 'nested\\.local\\run.json']) {
    for (const field of ['sources', 'allowed_paths']) {
      const task = validTask();
      task[field] = [relative];
      await assert.rejects(validateTask(root, task), `Expected ${field} path ${JSON.stringify(relative)} to be rejected`);
    }
  }
});

test('malformed command definitions and missing acceptance criteria are rejected by schema', async (t) => {
  const root = await fixture(t);
  const shellString = validTask();
  shellString.checks = [{ id: 'shell', command: 'node --test', args: 'arbitrary shell text' }];
  await assert.rejects(validateTask(root, shellString), /Invalid task/i);
  const noCriteria = validTask();
  noCriteria.acceptance_criteria = [];
  await assert.rejects(validateTask(root, noCriteria), /Invalid task/i);
});
