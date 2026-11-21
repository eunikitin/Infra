import assert from 'node:assert/strict';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { daguCommand, daguEnv, getRunStatus, startRun, startServer, writeWorkflow } from '../lib/dagu.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binary = path.join(root, '.tools', 'dagu', process.platform === 'win32' ? 'dagu.exe' : 'dagu');
let installed = false;
try { await access(binary); installed = true; } catch { /* bootstrap is intentionally explicit */ }
async function removeDefinition(file) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try { await rm(file, { force: true }); return; }
    catch (error) {
      if (!['EBUSY', 'EPERM'].includes(error.code) || attempt === 9) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

test('workflow snapshots honor repair limits and preserve paths with spaces', async (t) => {
  const runDir = path.join(root, '.local', 'dagu-tests', `render space ${randomUUID()}`);
  const workflow = await writeWorkflow(root, runDir, { mode: 'full', maxRepairCycles: 0, runtimeRoot: path.join(runDir, 'runtime space') });
  t.after(() => removeDefinition(workflow.path));
  const source = await readFile(workflow.snapshotPath, 'utf8');
  assert.match(source, /plan_1/);
  assert.doesNotMatch(source, /plan_2/);
  assert.match(source, /human_check/);
  assert.match(source, /human_verify/);
  assert.match(source, /runtime space\/scripts\/step\.mjs/);
  assert.doesNotMatch(source, /__\w+__/);
  await assert.rejects(writeWorkflow(root, runDir, { maxRepairCycles: 7 }), /maxRepairCycles/);
  await assert.rejects(writeWorkflow(root, runDir, { mode: 'full', maxRepairCycles: 0 }), /EEXIST/);
});

test('real Dagu repairs, persists manual gates, and resumes the same run', { skip: !installed, timeout: 90_000 }, async (t) => {
  const id = `test-${randomUUID()}`;
  const runDir = path.join(root, '.local', 'dagu-tests', id);
  const runtimeRoot = path.join(runDir, 'runtime space');
  await mkdir(path.join(runtimeRoot, 'scripts'), { recursive: true });
  await writeFile(path.join(runtimeRoot, 'scripts', 'step.mjs'), `
import {readFile,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';
const [step,,dir]=process.argv.slice(2);
const file=(stage)=>path.join(dir,stage+'-state.json');
async function state(stage){try{return JSON.parse(await readFile(file(stage),'utf8'));}catch{return {attempt:0,ready:false};}}
if(step.endsWith('-ready')&&!step.startsWith('assert')){console.log(String((await state(step.replace('-ready',''))).ready));}
else {
await appendFile(path.join(dir,'steps.log'),step+'\\n');
if(step==='plan'&&process.env.feedback)await writeFile(path.join(dir,'feedback.txt'),process.env.feedback);
if(step==='resolve-plan'||step==='resolve-result'){
const stage=step.replace('resolve-',''),previous=await state(stage);
await writeFile(file(stage),JSON.stringify({attempt:previous.attempt+1,ready:previous.attempt>=1}));
}
if(step==='finish')await writeFile(path.join(dir,'finished'),'ok');
}
`, 'utf8');
  const server = await startServer(root);
  const workflow = await writeWorkflow(root, runDir, { mode: 'full', mock: true, runtimeRoot });
  t.after(() => removeDefinition(workflow.path));
  const run = await startRun(root, runDir, { workflow, runId: id });
  const waitFor = async (pattern) => {
    const deadline = Date.now() + 20_000;
    let status = '';
    while (Date.now() < deadline) {
      try { status = await getRunStatus(root, run.name, id); } catch { /* first checkpoint pending */ }
      if (pattern.test(status)) return status;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`Dagu did not reach ${pattern}: ${status}`);
  };
  let status = await waitFor(/human_check.*\[waiting\]/i);
  assert.match(status, /plan_3.*\[skipped\]/i);
  assert.doesNotMatch(await readFile(path.join(runDir, 'steps.log'), 'utf8'), /execute/);
  // start exits at Waiting; the on-disk checkpoint is read independently by CLI and HTTP.
  const response = await fetch(`${server.url}/api/v1/dag-runs/${run.name}/${id}`);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.ok(JSON.stringify(saved).toLowerCase().includes('waiting'));
  await daguCommand(root, ['human-task', 'push-back', '--run-id', id, '--step', 'human_check', '--inputs-json', JSON.stringify({ feedback: 'Add the missing criterion' }), '--expected-iteration', '0', run.name]);
  await waitFor(/human_check.*\[waiting\]/i);
  assert.equal(await readFile(path.join(runDir, 'feedback.txt'), 'utf8'), 'Add the missing criterion');
  await daguCommand(root, ['human-task', 'complete', '--run-id', id, '--step', 'human_check', run.name]);
  status = await waitFor(/human_verify.*\[waiting\]/i);
  assert.match(status, /execute_3.*\[skipped\]/i);
  await daguCommand(root, ['human-task', 'complete', '--run-id', id, '--step', 'human_verify', run.name]);
  await waitFor(/^Succeeded/m);
  assert.equal(await readFile(path.join(runDir, 'finished'), 'utf8'), 'ok');
  assert.equal(daguEnv(root).DAGU_HOST, '127.0.0.1');
});
