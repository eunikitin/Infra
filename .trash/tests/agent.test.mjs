import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runAgent, redact } from '../lib/agent.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const task = {
  id: 'adapter-test', goal: 'Добавить проверку документации.', sources: [], constraints: [],
  acceptance_criteria: [{ id: 'A1', description: 'Проверка обнаруживает ошибку.' }],
  allowed_paths: ['lib/'], checks: [{ id: 'unit', command: 'node', args: ['--test'] }],
  limits: { max_repair_cycles: 2, agent_timeout_seconds: 60 },
};
const plan = {
  summary: 'Добавить проверку ссылок.', outcome: task.goal,
  steps: [{ id: 'S1', description: 'Добавить проверку и fixture.', paths: ['lib/checks.mjs'], acceptance_ids: ['A1'] }],
  checks: [{ criterion: 'A1', method: 'Запустить fixture с битой ссылкой.' }],
  out_of_scope: [], assumptions: [], blockers: [],
};

async function temporary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'infra-agent-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fixture(t, dir, source) {
  const filename = path.join(dir, 'codex-fixture.mjs');
  await writeFile(filename, source);
  const previous = process.env.INFRA_CODEX_BIN;
  process.env.INFRA_CODEX_BIN = filename;
  t.after(() => {
    if (previous === undefined) delete process.env.INFRA_CODEX_BIN;
    else process.env.INFRA_CODEX_BIN = previous;
  });
}

test('mock chain produces schema-valid independently labelled artifacts for every role', async (t) => {
  const dir = await temporary(t);
  for (const role of ['planner', 'text-reviewer', 'plan-reviewer', 'executor', 'result-reviewer']) {
    const result = await runAgent({ root, runDir: dir, role, input: { task }, mock: true });
    assert.match(result.output.summary, /MOCK/);
    const metadata = JSON.parse(await readFile(path.join(dir, result.artifacts.metadata), 'utf8'));
    assert.equal(metadata.mock, true);
    assert.equal(metadata.status, 'completed');
    assert.equal(metadata.sandbox, role === 'executor' ? 'workspace-write' : 'read-only');
    assert.equal(result.usage.total_tokens, null);
  }
});

test('real process fixture uses stdin and sandbox flags; retains usage without raw tool output', async (t) => {
  const dir = await temporary(t);
  const fakeSecret = 'adapter-secret-value-123456789';
  process.env.INFRA_TEST_TOKEN = fakeSecret;
  t.after(() => delete process.env.INFRA_TEST_TOKEN);
  await fixture(t, dir, `
    import {writeFileSync} from 'node:fs';
    let input=''; for await (const chunk of process.stdin) input+=chunk;
    const args=process.argv.slice(2);
    if (!input.includes('INPUT_JSON') || !args.includes('--ignore-user-config') || args[args.indexOf('--sandbox')+1]!=='read-only') process.exit(9);
    writeFileSync(args[args.indexOf('-o')+1], JSON.stringify(${JSON.stringify(plan)}));
    console.log(JSON.stringify({type:'item.completed',item:{type:'command_execution',command:'print secret',aggregated_output:'unknown-sensitive-command-output'}}));
    console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:3,output_tokens:5}}));
    console.error('credential=' + process.env.INFRA_TEST_TOKEN);
  `);
  const result = await runAgent({ root, runDir: dir, role: 'planner', input: { task } });
  assert.equal(result.output.summary, plan.summary);
  assert.deepEqual(result.usage, { input_tokens: 10, cached_input_tokens: 3, output_tokens: 5, total_tokens: 15 });
  const events = await readFile(path.join(dir, result.artifacts.events), 'utf8');
  assert.ok(!events.includes('unknown-sensitive-command-output'));
  assert.ok(!events.includes('print secret'));
  const stderr = await readFile(path.join(dir, result.artifacts.stderr), 'utf8');
  assert.ok(!stderr.includes(fakeSecret));
  assert.match(stderr, /REDACTED/);
});

test('nonzero exit blocks advancement even when a valid final JSON exists', async (t) => {
  const dir = await temporary(t);
  await fixture(t, dir, `
    import {writeFileSync} from 'node:fs';
    for await (const chunk of process.stdin) {}
    writeFileSync(process.argv[process.argv.indexOf('-o')+1], JSON.stringify(${JSON.stringify(plan)}));
    console.error('synthetic failure');process.exit(7);
  `);
  await assert.rejects(runAgent({ root, runDir: dir, role: 'planner', input: { task } }), /exited with 7/);
  await assert.rejects(access(path.join(dir, 'agents', 'planner-0.json')));
  const metadata = JSON.parse(await readFile(path.join(dir, 'agents', 'planner-0.meta.json'), 'utf8'));
  assert.equal(metadata.status, 'failed');
});

test('schema violation and error events cannot produce a completed artifact', async (t) => {
  const dir = await temporary(t);
  await fixture(t, dir, `
    import {writeFileSync} from 'node:fs';
    for await (const chunk of process.stdin) {}
    writeFileSync(process.argv[process.argv.indexOf('-o')+1], JSON.stringify({summary:'invalid'}));
  `);
  await assert.rejects(runAgent({ root, runDir: dir, role: 'planner', input: { task } }), /Invalid planner output/);
  await fixture(t, dir, `
    import {writeFileSync} from 'node:fs';
    for await (const chunk of process.stdin) {}
    writeFileSync(process.argv[process.argv.indexOf('-o')+1], JSON.stringify(${JSON.stringify(plan)}));
    console.log(JSON.stringify({type:'turn.failed',error:{message:'synthetic error'}}));
  `);
  await assert.rejects(runAgent({ root, runDir: dir, role: 'planner', input: { task } }), /failed turn or error/);
});

test('timeout terminates descendant process as well as Codex process', async (t) => {
  const dir = await temporary(t);
  const pidFile = path.join(dir, 'child.pid');
  await fixture(t, dir, `
    import {spawn} from 'node:child_process';
    import {writeFileSync} from 'node:fs';
    for await (const chunk of process.stdin) {}
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    writeFileSync(${JSON.stringify(pidFile)},String(child.pid));
    setInterval(()=>{},1000);
  `);
  await assert.rejects(runAgent({ root, runDir: dir, role: 'planner', input: { task }, timeoutMs: 250 }), /timed out/);
  const childPid = Number(await readFile(pidFile, 'utf8'));
  assert.throws(() => process.kill(childPid, 0), /ESRCH/);
});

test('unvetted project config and uninitialized GSD fail before agent start', async (t) => {
  const dir = await temporary(t);
  await mkdir(path.join(dir, '.codex'));
  await writeFile(path.join(dir, '.codex', 'config.toml'), '');
  await assert.rejects(runAgent({ root, workspace: dir, runDir: path.join(dir, 'runs'), role: 'planner', input: { task } }), /Unvetted project/);
  await rm(path.join(dir, '.codex', 'config.toml'));
  await assert.rejects(runAgent({ root, workspace: dir, runDir: path.join(dir, 'runs'), role: 'executor', input: { task, gsd_skill_path: 'installed-skill' } }), /GSD execution requires/);
});

test('redaction covers provider tokens and bearer credentials', () => {
  const value = redact('sk-1234567890abcdefghijkl Bearer abc.def.ghi password=synthetic-secret', {});
  assert.ok(!value.includes('1234567890abcdefghijkl'));
  assert.ok(!value.includes('abc.def.ghi'));
  assert.ok(!value.includes('synthetic-secret'));
});
