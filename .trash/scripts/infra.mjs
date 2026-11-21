import path from 'node:path';
import os from 'node:os';
import { mkdir, writeFile } from 'node:fs/promises';
import { ROOT, command, readJson, exists } from '../lib/project.mjs';
import { newRun, statusRun, decide, latestRun, returnFeedback } from '../lib/run.mjs';
import { ensureDagu, startServer } from '../lib/dagu.mjs';
import { checkDocuments, redact } from '../lib/checks.mjs';

const [action = 'help', ...args] = process.argv.slice(2);
try {
  if (action === 'plan' || action === 'phase') {
    const file = args.find(value => !value.startsWith('--'));
    if (!file) throw new Error(`Usage: npm run ${action} -- tasks/example.json [--mock]`);
    const started = await newRun(ROOT, file, { mode: action === 'phase' ? 'full' : 'plan', mock: args.includes('--mock') });
    console.log(`${started.mock ? 'MOCK ' : ''}Run: ${started.id}\nDagu: ${started.url}\nArtifacts: ${started.runDir}\nStatus: npm run infra -- status ${started.id}`);
  } else if (action === 'status') {
    const id = args[0] || await latestRun(ROOT);
    if (!id) throw new Error('No runs yet');
    const state = await statusRun(ROOT, id);
    const statusText = typeof state.status === 'string' ? state.status : JSON.stringify(state.status, null, 2);
    const waiting = /(?:human_check|human_verify)[^\n]*\[waiting\]/i.exec(statusText);
    const label = /Result: ([^\n]+)/.exec(statusText)?.[1] || statusText.split('\n')[0];
    console.log(`${state.manifest.mock ? 'MOCK ' : ''}Run: ${id}\nStatus: ${label}${waiting ? `\nGate: ${waiting[0]}` : ''}`);
    if (args.includes('--details')) console.log(statusText);
    if (state.failure) console.log(`Failure: ${state.failure.message}`);
    for (const stage of ['plan', 'result']) if (await exists(path.join(state.runDir, `report-${stage}.md`))) console.log(`Report: ${path.join(state.runDir, `report-${stage}.md`)}`);
  } else if (action === 'approve' || action === 'accept') {
    if (!args[0]) throw new Error(`Usage: npm run infra -- ${action} RUN_ID`);
    const delivered = await decide(ROOT, args[0], action);
    console.log(`Recorded ${action}; released ${delivered.step}. Inspect progress with npm run infra -- status ${args[0]}`);
  } else if (action === 'return') {
    const delivered = await returnFeedback(ROOT, args[0], args.slice(1).join(' '));
    console.log(`Feedback delivered; ${delivered.step} returned for revision.`);
  } else if (action === 'serve') {
    const server = await startServer(ROOT);
    console.log(`Dagu: ${server.url}\nPID: ${server.pid}`);
  } else if (action === 'doctor') {
    const codex = await command(process.env.INFRA_CODEX_BIN || 'codex', ['--version']);
    const auth = await command(process.env.INFRA_CODEX_BIN || 'codex', ['login', 'status']);
    let dagu;
    try { dagu = await ensureDagu(ROOT, { download: false }); } catch (error) { dagu = error.message; }
    const gsd = process.env.INFRA_GSD_EXECUTOR || path.join(os.homedir(), '.codex', 'agents', 'gsd-executor.md');
    console.log(JSON.stringify({ node: process.version, codex: codex.code === 0 ? codex.stdout : 'unavailable',
      codex_authenticated: auth.code === 0, dagu, gsd_executor_available: await exists(gsd), root: ROOT }, null, 2));
    if (codex.code !== 0 || auth.code !== 0) process.exitCode = 1;
  } else if (action === 'check') {
    const runDir = path.join(ROOT, '.local', 'checks');
    await mkdir(runDir, { recursive: true });
    const files = args.length ? args : ['README.md', 'product/Problem.md', 'product/GSDWorkflow.md', 'product/TextLint.md'];
    const result = await checkDocuments({ root: ROOT, files, runDir });
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'PASS') process.exitCode = 1;
  } else {
    console.log('Infra\n  npm run bootstrap\n  npm run doctor\n  npm run plan -- tasks/example.json [--mock]\n  npm run phase -- tasks/example.json [--mock]\n  npm run infra -- status [RUN_ID]\n  npm run infra -- approve RUN_ID\n  npm run infra -- accept RUN_ID\n  npm run infra -- serve\n  npm test\n');
  }
} catch (error) {
  console.error(redact(error.message));
  process.exitCode = 1;
}
