import path from 'node:path';
import os from 'node:os';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { runAgent } from '../lib/agent.mjs';
import { checkDocuments, runTaskChecks, redact } from '../lib/checks.mjs';
import { renderReport } from '../lib/report.mjs';
import { ROOT as runtimeRoot, readJson, writeJson, hash, exists, git, within } from '../lib/project.mjs';
import { planHash, resultHash, assertPlanApproval, assertResultApproval } from '../lib/evidence.mjs';

const args = process.argv.slice(2);
const action = args[0];
const runIndex = args.indexOf('--run');
if (!action || runIndex < 0 || !args[runIndex + 1]) throw new Error('Usage: node scripts/step.mjs STEP --run RUN_DIR');
const runDir = path.resolve(args[runIndex + 1]);
const manifest = await readJson(path.join(runDir, 'run.json'));
const root = manifest.project_root;
const task = await readJson(path.join(runDir, 'task.json'));
const sources = await readJson(path.join(runDir, 'sources.json'));
const file = name => path.join(runDir, `${name}.json`);
const optional = async (name, fallback = null) => await exists(file(name)) ? readJson(file(name)) : fallback;
const planState = () => optional('plan-state', { ready: false, attempt: -1 });
const resultState = () => optional('result-state', { ready: false, attempt: -1 });
const workspace = manifest.workspace || root;

async function event(type, data = {}) {
  const events = await optional('events', []);
  events.push({ at: new Date().toISOString(), action, type, ...data });
  await writeJson(file('events'), events);
}
async function call(role, input, attempt) {
  const result = await runAgent({
    root: runtimeRoot, workspace: role === 'executor' || role === 'result-reviewer' ? workspace : root,
    runDir, role, attempt, input: { task, sources, ...input }, mock: manifest.mock,
    timeoutMs: task.limits.agent_timeout_seconds * 1000, model: manifest.model || undefined,
  });
  await event('agent', { role, attempt, usage: result.usage, durationMs: result.durationMs, artifacts: result.artifacts, mock: manifest.mock });
  return result.output;
}
async function writeReport(stage) {
  const events = await optional('events', []);
  const agentEvents = events.filter(item => item.type === 'agent');
  const sum = key => agentEvents.length && agentEvents.every(item => item.usage?.[key] != null)
    ? agentEvents.reduce((total, item) => total + item.usage[key], 0) : null;
  const state = await (stage === 'result' ? resultState() : planState());
  const reportReviews = [];
  for (const [name, role] of stage === 'result' ? [['review-result', 'result-reviewer']] : [['review-text', 'text-reviewer'], ['review-plan', 'plan-reviewer']]) {
    const review = await optional(name);
    if (review) reportReviews.push({ ...review, role, artifacts: agentEvents.findLast(item => item.role === role)?.artifacts });
  }
  const report = renderReport({
    runDir, task, stage, plan: await optional('plan'),
    reviews: reportReviews,
    checks: await optional(stage === 'result' ? 'checks-result' : 'checks-plan'), execution: await optional('execution'),
    telemetry: { elapsed_seconds: Math.round((Date.now() - Date.parse(manifest.created_at)) / 1000), waiting_seconds: null,
      agent_calls: agentEvents.length, repair_cycles: Math.max(0, state.attempt), mock: manifest.mock,
      usage: { input_tokens: sum('input_tokens'), cached_input_tokens: sum('cached_input_tokens'), output_tokens: sum('output_tokens') } },
    mode: manifest.mock ? 'mock' : 'real',
  });
  await writeFile(path.join(runDir, `report-${stage}.md`), report, 'utf8');
  return report;
}
function blockers(review, requiredCriteria = []) {
  if (!review) return ['Review missing'];
  const problems = [];
  if (review.verdict !== 'PASS') problems.push(`${review.role}: ${review.summary}`);
  for (const finding of review.findings ?? []) if (finding.severity === 'blocker') problems.push(`${finding.id}: ${finding.evidence}`);
  for (const id of requiredCriteria) {
    const entries = review.criteria?.filter(item => item.id === id) ?? [];
    if (entries.length !== 1 || entries[0].status !== 'PASS') problems.push(`Criterion ${id} must be reported once with PASS`);
  }
  for (const entry of review.criteria ?? []) if (!requiredCriteria.includes(entry.id)) problems.push(`Unknown review criterion: ${entry.id}`);
  return problems;
}
async function currentPlanHash() { return planHash(runDir); }
async function currentResultHash() { return resultHash(runDir); }
async function untrackedContents() {
  const names = (await git(workspace, ['ls-files', '--others', '--exclude-standard'])).split('\n').filter(Boolean);
  const result = [];
  for (const name of names) { const target = path.resolve(workspace, name); if (within(workspace, target)) result.push([name, hash(await readFile(target))]); }
  return result;
}
async function changedPaths() {
  const tracked = await git(workspace, ['diff', '--name-only', manifest.base_sha]);
  const untracked = await git(workspace, ['ls-files', '--others', '--exclude-standard']);
  return [...new Set(`${tracked}\n${untracked}`.split('\n').filter(Boolean))];
}
function taskAllowed(relative) { return task.allowed_paths.some(item => relative === item || (item.endsWith('/') && relative.startsWith(item))); }
function allowed(relative) { return relative.startsWith('.planning/') || taskAllowed(relative); }
async function prepareGsd() {
  const candidates = [process.env.INFRA_GSD_EXECUTOR,
    path.join(os.homedir(), '.codex', 'agents', 'gsd-executor.md'),
    path.join(os.homedir(), '.agents', 'agents', 'gsd-executor.md')].filter(Boolean);
  const executor = (await Promise.all(candidates.map(async name => await exists(name) ? name : null))).find(Boolean);
  if (!executor) throw new Error('GSD executor not found. Set INFRA_GSD_EXECUTOR to the installed gsd-executor.md contract.');
  const phase = path.join(workspace, '.planning', 'phases', '01-infra-task');
  const plan = await optional('plan');
  await mkdir(phase, { recursive: true });
  if (!await exists(path.join(phase, '01-01-PLAN.md'))) {
    const files = {
      'PROJECT.md': `# Infra task ${task.id}\n\n${task.goal}\n\nScope: one approved task. No autonomous next phase.\n`,
      'ROADMAP.md': `# Roadmap\n\n## Phase 1: Infra task\n\nGoal: ${task.goal}\n\nPlans:\n- [ ] 01-01-PLAN.md\n`,
      'STATE.md': `# State\n\nCurrent phase: 01\nCurrent plan: 01\nStatus: approved for execution of one plan\n`,
      'config.json': JSON.stringify({ mode: 'interactive', commit_docs: false, workflow: { auto_advance: false, research: false, plan_check: false, verifier: false } }, null, 2),
    };
    for (const [name, content] of Object.entries(files)) await writeFile(path.join(workspace, '.planning', name), `${content}\n`, 'utf8');
    const tasks = plan.steps.map(item => `<task type="auto">\n<name>${item.id}: ${item.description}</name>\n<files>${item.paths.join(', ')}</files>\n<action>${item.description}\nAcceptance: ${item.acceptance_ids.join(', ')}</action>\n<verify>Run the approved task checks; preserve observed exit codes.</verify>\n<done>Relevant acceptance criteria are demonstrated.</done>\n</task>`).join('\n\n');
    const text = `---\nphase: 01-infra-task\nplan: 01\ntype: execute\nwave: 1\ndepends_on: []\nautonomous: true\nfiles_modified: ${JSON.stringify(task.allowed_paths)}\nrequirements: ${JSON.stringify(task.acceptance_criteria.map(c => c.id))}\n---\n\n<objective>\n${task.goal}\n</objective>\n\n<context>\nApproved plan: ${path.join(runDir, 'plan.json')}\nTask and immutable source snapshots: ${runDir}\nOnly this plan is approved. Stop after its summary.\nConstraints: ${task.constraints.join('; ')}\n</context>\n\n<tasks>\n${tasks}\n</tasks>\n\n<verification>\n${task.checks.map(c => `${c.command} ${c.args.join(' ')}`).join('\n')}\n</verification>\n\n<success_criteria>\n${task.acceptance_criteria.map(c => `${c.id}: ${c.description}`).join('\n')}\n</success_criteria>\n\n<output>\nCreate .planning/phases/01-infra-task/01-01-SUMMARY.md. No next phase or publication.\n</output>\n`;
    await writeFile(path.join(phase, '01-01-PLAN.md'), text, 'utf8');
  }
  return executor;
}

try {
  if (action === 'plan-ready' || action === 'result-ready') {
    const state = await (action === 'plan-ready' ? planState() : resultState());
    console.log(state.ready ? 'true' : 'false');
  } else if (action === 'plan') {
    const previous = await planState();
    const attempt = previous.attempt + 1;
    await writeJson(file('plan-attempt'), { attempt });
    const output = await call('planner', { previous_plan: await optional('plan'), feedback: [await optional('review-text'), await optional('review-plan')].filter(Boolean), human_feedback: process.env.feedback || (await optional('human-feedback'))?.feedback || null, deterministic_checks: await optional('checks-plan') }, attempt);
    await writeJson(file('plan'), output);
  } else if (action === 'check-plan') {
    const checked = await checkDocuments({ root, files: task.sources.filter(name => /\.md$/i.test(name)), runDir });
    await writeJson(file('checks-plan'), checked);
  } else if (action === 'review-text' || action === 'review-plan') {
    const role = action === 'review-text' ? 'text-reviewer' : 'plan-reviewer';
    const { attempt } = await readJson(file('plan-attempt'));
    const output = await call(role, { plan: await optional('plan'), deterministic_checks: await optional('checks-plan') }, attempt);
    await writeJson(file(action), output);
  } else if (action === 'resolve-plan') {
    const { attempt } = await readJson(file('plan-attempt'));
    const checks = await optional('checks-plan');
    const problems = [...blockers(await optional('review-text'), ['TEXT']), ...blockers(await optional('review-plan'), task.acceptance_criteria.map(c => c.id))];
    if (checks?.status !== 'PASS') problems.push('Document checks failed or are unavailable');
    const plan = await optional('plan');
    problems.push(...(plan?.blockers ?? []));
    const ids = new Set(task.acceptance_criteria.map(c => c.id));
    for (const step of plan?.steps ?? []) {
      if (step.paths.some(relative => !taskAllowed(relative))) problems.push(`Step ${step.id} changes paths outside the task`);
      if (step.acceptance_ids.some(id => !ids.has(id))) problems.push(`Step ${step.id} references unknown acceptance criteria`);
    }
    for (const id of ids) {
      if (!plan?.steps.some(step => step.acceptance_ids.includes(id))) problems.push(`No work covers ${id}`);
      if (!plan?.checks.some(check => check.criterion === id)) problems.push(`No planned check for ${id}`);
    }
    for (const check of plan?.checks ?? []) if (!ids.has(check.criterion)) problems.push(`Unknown planned check criterion: ${check.criterion}`);
    await writeJson(file('plan-state'), { ready: problems.length === 0, attempt, blockers: problems, artifact_sha256: await currentPlanHash() });
    await writeReport('plan');
  } else if (action === 'report-plan' || action === 'report-result') {
    console.log(await writeReport(action === 'report-plan' ? 'plan' : 'result'));
  } else if (action === 'assert-plan-ready' || action === 'assert-result-ready') {
    const state = await (action === 'assert-plan-ready' ? planState() : resultState());
    if (!state.ready) throw new Error(`Repair limit reached: ${state.blockers?.join('; ') || 'No verified result'}`);
  } else if (action === 'validate-plan-approval') {
    await assertPlanApproval(runDir);
    if (manifest.mode === 'full' && !manifest.workspace) throw new Error('Execution workspace missing');
  } else if (action === 'execute') {
    const previous = await resultState();
    const attempt = previous.attempt + 1;
    await writeJson(file('result-attempt'), { attempt });
    if (!manifest.mock && !await exists(file('approval-plan'))) throw new Error('Approved plan required');
    const gsd = manifest.mock ? null : await prepareGsd();
    const output = await call('executor', { plan: await optional('plan'), feedback: await optional('review-result'), human_feedback: process.env.feedback || (await optional('human-feedback'))?.feedback || null, gsd_skill_path: gsd, plan_path: '.planning/phases/01-infra-task/01-01-PLAN.md' }, attempt);
    await writeJson(file('execution'), output);
  } else if (action === 'check-result') {
    let checked;
    if (manifest.mock) {
      checked = { status: 'PASS', checks: task.checks.map(check => ({ id: check.id, status: 'PASS', evidence: 'MOCK: no command executed' })), findings: [], mock: true };
    } else {
      checked = await runTaskChecks({ root, workspace, task, runDir });
      const paths = await changedPaths();
      const outside = paths.filter(relative => !allowed(relative));
      if (outside.length) { checked.status = 'FAIL'; checked.checks.push({ id: 'scope', status: 'FAIL', evidence: `Changes outside allowed paths: ${outside.join(', ')}` }); }
      const summary = path.join(workspace, '.planning', 'phases', '01-infra-task', '01-01-SUMMARY.md');
      if (!await exists(summary)) { checked.status = 'FAIL'; checked.checks.push({ id: 'gsd-summary', status: 'FAIL', evidence: 'GSD SUMMARY.md missing; harness execution is not established' }); }
      checked.changed_files = paths;
    }
    await writeJson(file('checks-result'), checked);
  } else if (action === 'review-result') {
    const { attempt } = await readJson(file('result-attempt'));
    const output = await call('result-reviewer', { plan: await optional('plan'), execution: await optional('execution'), deterministic_checks: await optional('checks-result'), diff: manifest.mock ? 'MOCK' : await git(workspace, ['diff', manifest.base_sha]), untracked: manifest.mock ? [] : await untrackedContents() }, attempt);
    await writeJson(file('review-result'), output);
  } else if (action === 'resolve-result') {
    const { attempt } = await readJson(file('result-attempt'));
    const problems = blockers(await optional('review-result'), task.acceptance_criteria.map(c => c.id));
    if ((await optional('checks-result'))?.status !== 'PASS') problems.push('Actual checks failed or not run');
    if ((await optional('execution'))?.needs_replan) problems.push('Executor requests a revised plan; return to planning');
    await writeJson(file('result-state'), { ready: problems.length === 0, attempt, blockers: problems, artifact_sha256: await currentResultHash() });
    await writeReport('result');
  } else if (action === 'finish') {
    const decision = await assertResultApproval(runDir);
    await writeJson(file('completion'), { status: 'DONE', at: new Date().toISOString(), artifact_sha256: decision.artifact_sha256, mock: manifest.mock });
    await event('finished');
  } else {
    throw new Error(`Unknown step: ${action}`);
  }
} catch (error) {
  await writeJson(file('failure'), { action, message: redact(error.message), at: new Date().toISOString(), mock: manifest.mock });
  console.error(redact(error.message));
  process.exitCode = 1;
}
