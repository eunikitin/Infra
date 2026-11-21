import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import YAML from 'yaml';

const PHASE = '01-infra-task';
const PLAN = '01-01';
const digest = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const line = value => String(value).replaceAll(/\r?\n/g, ' ').replaceAll('|', '\\|');
async function exists(target) { try { await access(target); return true; } catch { return false; } }
async function readJson(target) { return JSON.parse(await readFile(target, 'utf8')); }

async function discoverGsd() {
  const executor = process.env.INFRA_GSD_EXECUTOR || path.join(os.homedir(), '.codex', 'agents', 'gsd-executor.md');
  if (!await exists(executor)) throw new Error('GSD executor not found. Install GSD or set INFRA_GSD_EXECUTOR to its gsd-executor.md.');
  const executorText = await readFile(executor, 'utf8');
  if (!/gsd-executor/.test(executorText) || !/<execution_flow>/.test(executorText)) {
    throw new Error('GSD executor does not contain the installed gsd-executor execution contract.');
  }
  const installRoot = path.dirname(path.dirname(path.resolve(executor)));
  const candidates = process.env.INFRA_GSD_TOOLS ? [process.env.INFRA_GSD_TOOLS] : [
    path.join(installRoot, 'gsd-core', 'bin', 'gsd-tools.cjs'),
    path.join(os.homedir(), '.codex', 'gsd-core', 'bin', 'gsd-tools.cjs'),
  ];
  const tools = candidates.find(candidate => candidate && candidate.endsWith('.cjs') && candidate.length);
  let resolvedTools;
  for (const candidate of candidates) if (candidate.endsWith('.cjs') && await exists(candidate)) { resolvedTools = path.resolve(candidate); break; }
  if (!resolvedTools) throw new Error(`GSD runtime helper not found${tools ? `: ${tools}` : ''}. Set INFRA_GSD_TOOLS to the installed gsd-tools.cjs.`);
  const toolsText = await readFile(resolvedTools, 'utf8');
  const versionFile = path.resolve(path.dirname(resolvedTools), '..', 'VERSION');
  return {
    executor: path.resolve(executor), executor_sha256: digest(executorText),
    tools: resolvedTools, tools_sha256: digest(toolsText),
    version: await exists(versionFile) ? (await readFile(versionFile, 'utf8')).trim() : 'unknown',
  };
}

async function validateNativeScaffold(workspace, tools) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tools, 'query', 'init.execute-phase', '1'], { cwd: workspace, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 15000);
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 1024 * 1024) child.kill(); });
    child.stderr.resume();
    child.once('error', () => { clearTimeout(timer); reject(new Error('Cannot start the installed GSD runtime helper.')); });
    child.once('close', code => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('GSD runtime helper timed out while validating the native phase.'));
      else if (code !== 0) reject(new Error(`GSD runtime helper rejected the native phase (exit ${code}).`));
      else {
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error('GSD runtime helper returned invalid init.execute-phase JSON.')); }
      }
    });
  });
  if (result.phase_found !== true || result.state_exists !== true || result.roadmap_exists !== true || result.plan_count !== 1) {
    throw new Error('Installed GSD runtime did not recognize the prepared single-plan phase.');
  }
  return { phase_found: true, state_exists: true, roadmap_exists: true, plan_count: 1 };
}

function nativeFiles({ runDir, task, plan }) {
  const date = new Date().toISOString().slice(0, 10);
  const acceptance = task.acceptance_criteria;
  const goal = line(task.goal);
  const requirements = acceptance.map(item => item.id);
  const tasks = plan.steps.map(item => `<task type="auto">\n<name>${xml(item.id)}: ${xml(item.description)}</name>\n<files>${xml(item.paths.join(', '))}</files>\n<action>${xml(item.description)}\nAcceptance: ${xml(item.acceptance_ids.join(', '))}\nDo not run Git mutations: the infrastructure owns the task commit outside the model sandbox.</action>\n<verify>Use the approved structured checks in the task snapshot. Record command, exit code and observed result.</verify>\n<done>${xml(acceptance.filter(criterion => item.acceptance_ids.includes(criterion.id)).map(criterion => `${criterion.id}: ${criterion.description}`).join('; '))}</done>\n</task>`).join('\n\n');
  const frontmatter = YAML.stringify({ phase: PHASE, plan: '01', type: 'execute', wave: 1, depends_on: [], autonomous: true, files_modified: [...task.allowed_paths, '.planning/'], requirements });
  const taskSnapshot = path.join(runDir, 'task.json');
  const approvedPlan = path.join(runDir, 'plan.json');
  return {
    'PROJECT.md': `# Infra task ${line(task.id)}\n\n## What This Is\n\nOne approved task executed in an isolated worktree.\n\n## Core Value\n\n${goal}\n\n## Requirements\n\n${acceptance.map(item => `- ${line(item.id)}: ${line(item.description)}`).join('\n')}\n\n## Constraints\n\n${task.constraints.map(item => `- ${line(item)}`).join('\n') || '- Only this approved plan.'}\n\n## Key Decisions\n\n| Decision | Rationale | Outcome |\n|----------|-----------|---------|\n| Infrastructure owns Git mutations | Codex workspace-write protects Git metadata | One observed task commit after deterministic checks |\n`,
    'STATE.md': `---\ngsd_state_version: '1.0'\ncurrent_phase: '01'\ncurrent_phase_name: Infra task\ncurrent_plan: 1\ntotal_plans: 1\nstatus: ready_to_execute\nprogress:\n  total_phases: 1\n  completed_phases: 0\n  total_plans: 1\n  completed_plans: 0\n  percent: 0\n---\n\n# Project State\n\n## Project Reference\n\nSee: .planning/PROJECT.md\n\n**Core value:** ${goal}\n**Current focus:** Infra task ${line(task.id)}\n\n## Current Position\n\nPhase: 1 of 1 (Infra task)\nPlan: 1 of 1 in current phase\nStatus: Ready to execute\nLast activity: ${date} — Approved one task; waiting for execution.\n\nProgress: [----------] 0%\n\n## Performance Metrics\n\n| Phase | Plans | Total | Avg/Plan |\n|-------|-------|-------|----------|\n| 01 | 0 | 0 | 0 |\n\n## Accumulated Context\n\n### Decisions\n\n- Git operations belong to the infrastructure outside the model sandbox.\n\n### Pending Todos\n\nNone.\n\n### Blockers/Concerns\n\nNone reported before execution.\n\n## Session Continuity\n\nLast session: ${date}\nStopped at: Approved task, ready to execute.\nResume file: None\n`,
    'ROADMAP.md': `# Roadmap: Infra task ${line(task.id)}\n\n## Phases\n\n- [ ] **Phase 1: Infra task** - ${goal}\n\n## Phase Details\n\n### Phase 1: Infra task\n\n**Goal**: ${goal}\n**Depends on**: Nothing\n**Requirements**: ${requirements.join(', ')}\n**Success Criteria**:\n${acceptance.map((item, i) => `${i + 1}. ${line(item.id)}: ${line(item.description)}`).join('\n')}\n**Plans**: 1 plan\n\nPlans:\n- [ ] 01-01: ${line(plan.summary)}\n\n## Progress\n\n| Phase | Plans Complete | Status | Completed |\n|-------|----------------|--------|-----------|\n| 1. Infra task | 0/1 | Not started | - |\n`,
    'REQUIREMENTS.md': `# Requirements: Infra task ${line(task.id)}\n\n**Defined:** ${date}\n**Core Value:** ${goal}\n\n## v1 Requirements\n\n### Approved task\n\n${acceptance.map(item => `- [ ] **${line(item.id)}**: ${line(item.description)}`).join('\n')}\n\n## Traceability\n\n| Requirement | Phase | Status |\n|-------------|-------|--------|\n${acceptance.map(item => `| ${line(item.id)} | Phase 1 | Pending |`).join('\n')}\n`,
    'config.json': `${JSON.stringify({ mode: 'interactive', commit_docs: false, parallelization: false, branching_strategy: 'none', workflow: { auto_advance: false, research: false, plan_check: false, verifier: false, use_worktrees: false } }, null, 2)}\n`,
    [`phases/${PHASE}/${PLAN}-PLAN.md`]: `---\n${frontmatter}---\n\n<objective>\n${xml(task.goal)}\n</objective>\n\n<context>\n@.planning/PROJECT.md\n@.planning/STATE.md\n@.planning/REQUIREMENTS.md\nApproved JSON plan: ${xml(approvedPlan)}\nOriginal structured task and checks: ${xml(taskSnapshot)}\nImmutable source snapshots: ${xml(path.join(runDir, 'sources.json'))}\nOnly this plan is approved. No next phase or publication.\n</context>\n\n<adapter_contract>\nOrchestrator-worktree: infrastructure created the worktree and owns every Git mutation.\nExecute all approved steps as one bounded task. Do not stage, commit, reset, clean, switch branches or invent commit hashes.\nInfrastructure will inspect scope, run deterministic checks and create one task commit before independent review.\nThis adapter does not claim native per-step commit guarantees.\n</adapter_contract>\n\n<tasks>\n${tasks}\n</tasks>\n\n<verification>\n${xml(task.checks.length ? JSON.stringify(task.checks, null, 2) : 'No task commands configured: verify each acceptance criterion by observed file evidence.')}\n</verification>\n\n<success_criteria>\n${acceptance.map(item => `${xml(item.id)}: ${xml(item.description)}`).join('\n')}\n</success_criteria>\n\n<output>\nCreate .planning/phases/${PHASE}/${PLAN}-SUMMARY.md with native YAML frontmatter: phase: ${PHASE}, plan: '01', status: executed, git_handling: orchestrator.\nInclude ## Changes, ## Verification, ## Git handling, and ## Self-Check: PASSED only when actually checked.\nList every original acceptance ID and observed evidence. Report unrun checks honestly. Git handling must state that infrastructure performs the pending commit; provide no fabricated hashes or commit counts.\nUpdate STATE.md/ROADMAP.md/REQUIREMENTS.md with observed execution facts; human acceptance remains pending. Stop after this single plan.\n</output>\n`,
  };
}

/** Materialize one native GSD plan in an adapter-owned isolated task worktree. */
export async function prepareGsd({ workspace, runDir, task, plan }) {
  const installed = await discoverGsd();
  const planning = path.join(workspace, '.planning');
  const metadataFile = path.join(planning, 'infra-adapter.json');
  const identity = { task_sha256: digest(task), plan_sha256: digest(plan) };
  if (await exists(metadataFile)) {
    const previous = await readJson(metadataFile);
    if (previous.task_sha256 !== identity.task_sha256 || previous.plan_sha256 !== identity.plan_sha256) throw new Error('GSD worktree belongs to a different approved task or plan.');
    if (previous.executor_sha256 !== installed.executor_sha256 || previous.tools_sha256 !== installed.tools_sha256) throw new Error('Installed GSD contract changed during the run. Start a new run.');
  } else {
    for (const name of ['PROJECT.md', 'STATE.md', 'ROADMAP.md', 'REQUIREMENTS.md', 'config.json', `phases/${PHASE}/${PLAN}-PLAN.md`]) {
      if (await exists(path.join(planning, name))) throw new Error('Existing .planning is not owned by the bounded Infra adapter; refusing to overwrite it.');
    }
    const files = nativeFiles({ runDir, task, plan });
    for (const [name, content] of Object.entries(files)) {
      const target = path.join(planning, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
    }
  }
  const native = await validateNativeScaffold(workspace, installed.tools);
  await writeFile(metadataFile, `${JSON.stringify({ adapter_version: 1, task_id: task.id, ...identity, ...installed, native, git_handling: 'orchestrator', per_step_commits: false, acceptance_ids: task.acceptance_criteria.map(item => item.id) }, null, 2)}\n`, 'utf8');
  return installed.executor;
}

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error('Native YAML frontmatter is missing.');
  const value = YAML.parse(match[1]);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Native YAML frontmatter must be an object.');
  return { value, body: text.slice(match[0].length) };
}

/** Check model-created GSD evidence. This does not attest to Git commits or task checks. */
export async function verifyGsd({ workspace }) {
  const failures = [];
  try {
    const planning = path.join(workspace, '.planning');
    const metadata = await readJson(path.join(planning, 'infra-adapter.json'));
    const planPath = path.join(planning, 'phases', PHASE, `${PLAN}-PLAN.md`);
    const summaryPath = path.join(planning, 'phases', PHASE, `${PLAN}-SUMMARY.md`);
    const nativePlan = frontmatter(await readFile(planPath, 'utf8')).value;
    if (nativePlan.phase !== PHASE || Number(nativePlan.plan) !== 1) failures.push('Native plan identity differs from the bounded phase.');
    if ((await stat(summaryPath)).size > 256 * 1024) failures.push('GSD summary exceeds the 256 KB evidence limit.');
    else {
      const summary = frontmatter(await readFile(summaryPath, 'utf8'));
      if (summary.value.phase !== PHASE || Number(summary.value.plan) !== 1) failures.push('GSD summary references a different plan.');
      if (!['executed', 'complete'].includes(summary.value.status)) failures.push('GSD summary must report observed execution status.');
      if (summary.value.git_handling !== 'orchestrator') failures.push('GSD summary must declare infrastructure-owned Git operations.');
      if (summary.body.trim().length < 100) failures.push('GSD summary contains insufficient execution evidence.');
      for (const heading of ['Changes', 'Verification', 'Git handling', 'Self-Check: PASSED']) {
        if (!summary.body.includes(`## ${heading}`)) failures.push(`GSD summary is missing ${heading}.`);
      }
      for (const id of metadata.acceptance_ids ?? []) if (!summary.body.includes(id)) failures.push(`GSD summary omits acceptance criterion ${id}.`);
      if (/## Self-Check:\s*FAILED/i.test(summary.body)) failures.push('GSD summary records failed self-check.');
      if (summary.value.commits !== undefined || summary.value.plan_head_before !== undefined || summary.value.plan_head_after !== undefined) failures.push('Model-created GSD summary must not attest to infrastructure-owned commits.');
    }
    const state = frontmatter(await readFile(path.join(planning, 'STATE.md'), 'utf8'));
    if (!state.body.includes('## Current Position')) failures.push('Native STATE.md Current Position is missing.');
    for (const name of ['ROADMAP.md', 'REQUIREMENTS.md']) {
      if (!(await readFile(path.join(planning, name), 'utf8')).trim()) failures.push(`${name} is empty.`);
    }
  } catch (error) {
    failures.push(error.code === 'ENOENT' ? 'Required native GSD scaffold or SUMMARY.md is missing.' : `Invalid GSD evidence: ${error.message}`);
  }
  return { passed: failures.length === 0, evidence: failures.length ? failures.join(' ') : 'Native single-plan scaffold and structured GSD SUMMARY verified; Git commit and task checks are verified separately by infrastructure.' };
}
