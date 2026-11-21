import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { redact } from './checks.mjs';

const statuses = new Set(['PASS', 'FAIL', 'NOT_RUN', 'UNKNOWN']);
const escaped = (value) => redact(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ').trim();
const valueOf = (value) => value?.output ?? value;
const relativeLink = (runDir, filename) => {
  const relative = path.isAbsolute(filename) ? path.relative(runDir, filename) : filename;
  return relative.split(path.sep).join('/').split('/').map((part) => encodeURIComponent(part)).join('/');
};

function observedChecks(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input.flatMap(observedChecks);
  if (input.id && statuses.has(input.status)) return [input];
  if (Array.isArray(input.checks)) return observedChecks(input.checks);
  return Object.values(input).filter((entry) => entry && typeof entry === 'object').flatMap(observedChecks);
}

function reviewsList(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input.flatMap(reviewsList);
  if (input.output?.verdict) return [{ ...input.output, role: input.role ?? input.name }];
  if (input.verdict) return [input];
  return Object.entries(input).flatMap(([role, value]) => reviewsList(value).map((review) => ({ role, ...review })));
}

function uniqueFindings(reviews, checks) {
  const result = new Map();
  const add = (finding) => {
    const detail = finding.evidence ?? finding.message ?? '';
    const key = `${finding.criterion ?? ''}|${finding.location ?? ''}|${detail}`;
    if (!result.has(key)) result.set(key, finding);
  };
  for (const review of reviews) for (const finding of review.findings ?? []) add(finding);
  const visit = (entry) => {
    if (!entry) return;
    if (Array.isArray(entry)) { for (const value of entry) visit(value); return; }
    if (typeof entry !== 'object') return;
    for (const finding of entry.findings ?? []) add(finding);
    for (const [key, value] of Object.entries(entry)) if (key !== 'findings' && value && typeof value === 'object') visit(value);
  };
  visit(checks);
  return [...result.values()];
}

function usageSummary(telemetry) {
  if (!telemetry) return 'Токены: неизвестно. Стоимость: неизвестно.';
  if (telemetry.usage) {
    const usage = telemetry.usage;
    const known = typeof usage.input_tokens === 'number' && typeof usage.output_tokens === 'number';
    const tokens = known ? `${usage.input_tokens + usage.output_tokens} (вход ${usage.input_tokens}, выход ${usage.output_tokens}; кеш: ${typeof usage.cached_input_tokens === 'number' ? usage.cached_input_tokens : 'неизвестно'})` : 'неизвестно / неполные данные';
    const elapsed = typeof telemetry.elapsed_seconds === 'number' ? ` Длительность: ${telemetry.elapsed_seconds.toFixed(1)} с.` : '';
    const calls = typeof telemetry.agent_calls === 'number' ? ` Вызовы агентов: ${telemetry.agent_calls}.` : '';
    return `Токены: ${tokens}. Стоимость: неизвестно.${elapsed}${calls}`;
  }
  const calls = Array.isArray(telemetry) ? telemetry : telemetry.calls ?? telemetry.agents ?? telemetry.steps ?? [telemetry];
  const usages = calls.map((call) => call.usage ?? call.telemetry?.usage).filter(Boolean);
  const observed = (key) => usages.length === calls.length && usages.length > 0 && usages.every((usage) => typeof usage[key] === 'number');
  const total = (key) => usages.reduce((sum, usage) => sum + (usage[key] ?? 0), 0);
  const tokens = observed('total_tokens') ? `${total('total_tokens')} (по событиям ${calls.length} вызовов)` : 'неизвестно / неполные данные';
  const cost = typeof telemetry.cost_usd === 'number' ? `$${telemetry.cost_usd}` : 'неизвестно';
  const duration = typeof telemetry.durationMs === 'number' ? ` Длительность: ${(telemetry.durationMs / 1000).toFixed(1)} с.` : '';
  return `Токены: ${tokens}. Стоимость: ${cost}.${duration}`;
}

/** This report separates a proposed plan from observed execution evidence. */
export function renderReport({ runDir = '.', task = {}, stage = 'plan', plan, reviews, checks, execution, telemetry, mode } = {}) {
  plan = valueOf(plan);
  execution = valueOf(execution);
  const allChecks = observedChecks(checks);
  const allReviews = reviewsList(reviews);
  const executionStage = /exec|implement|result|verify/i.test(stage);
  const mock = mode === 'mock' || mode === 'MOCK' || telemetry?.mode === 'mock' || telemetry?.mock;
  const failingCheck = allChecks.some((check) => check.blocking !== false && check.status !== 'PASS' && check.status !== 'NOT_RUN');
  const failedReview = allReviews.some((review) => review.verdict !== 'PASS' || review.findings?.some((finding) => finding.severity === 'blocker') || review.criteria?.some((criterion) => criterion.status !== 'PASS'));
  const noReviews = allReviews.length === 0;
  const uncoveredCriteria = (task.acceptance_criteria ?? []).some((criterion) => !allReviews.some((review) => review.criteria?.some((entry) => entry.id === criterion.id)));
  const missingCommands = executionStage && (task.checks ?? []).some((command) => !allChecks.some((check) => check.id === command.id && check.status === 'PASS' && typeof check.exitCode === 'number'));
  const noExecutionEvidence = executionStage && (!allChecks.some((check) => check.status === 'PASS' && check.id !== 'remote-links') || missingCommands);
  const blocked = stage === 'blocked' || failingCheck || failedReview || noReviews || uncoveredCriteria || noExecutionEvidence || plan?.blockers?.length || execution?.needs_replan;
  const status = blocked ? 'Требуется доработка' : executionStage ? 'Готово к приёмке человеком' : 'План готов к рассмотрению';
  const lines = [
    `# ${mock ? 'MOCK — ' : ''}Отчёт: ${escaped(task.id ?? 'запуск')}`,
    '',
    `**${status}.** ${escaped(execution?.summary ?? plan?.summary ?? 'Итог агента отсутствует.')}`,
    '',
    `Цель: ${escaped(task.goal ?? 'не указана')}`,
    `Этап: ${escaped(stage)}. ${mock ? '**Демонстрационный режим: агенты и их выводы смоделированы.**' : 'Выводы агентов требуют сопоставления с приведёнными доказательствами.'}`,
    '',
  ];
  if (!executionStage) lines.push('Проверен проект плана. Выполнение задачи и прохождение будущих проверок этим не подтверждены.', '');
  lines.push('| Критерий | Статус | Доказательство |', '| --- | --- | --- |');
  for (const criterion of task.acceptance_criteria ?? []) {
    const observations = allReviews.flatMap((review) => (review.criteria ?? []).filter((entry) => entry.id === criterion.id).map((entry) => ({ ...entry, role: review.role })));
    let status = observations.length ? observations.some((entry) => entry.status === 'FAIL') ? 'FAIL' : observations.every((entry) => entry.status === 'PASS') ? 'PASS' : 'UNKNOWN' : 'NOT_RUN';
    // Plan reviewers assess coverage only; their PASS must never imply completed implementation.
    const label = !executionStage && status === 'PASS' ? 'Покрыт планом' : status;
    const evidence = observations.map((entry) => `${entry.role ? `${entry.role}: ` : ''}${entry.evidence}`).join('; ') || 'Наблюдаемого подтверждения нет.';
    lines.push(`| ${escaped(criterion.id)} — ${escaped(criterion.description)} | ${label} | ${escaped(evidence)} |`);
  }
  lines.push('', 'Проверки:', '');
  if (allChecks.length) for (const check of allChecks) lines.push(`- **${escaped(check.id)}: ${check.status}**${check.blocking === false ? ' (не блокирует)' : ''}. ${escaped(check.evidence)}`);
  else lines.push('- NOT_RUN: результатов проверок нет.');
  if (noReviews) lines.push('- Независимое ревью: NOT_RUN.');
  else for (const review of allReviews) lines.push(`- **${escaped(review.role ?? 'reviewer')}: ${review.verdict}**. ${escaped(review.summary)}`);
  const findings = uniqueFindings(allReviews, checks);
  if (findings.length || plan?.blockers?.length || execution?.limitations?.length) {
    lines.push('', 'Существенные замечания:', '');
    const serious = findings.filter((finding) => !['warning', 'info'].includes(finding.severity));
    const warnings = findings.filter((finding) => ['warning', 'info'].includes(finding.severity));
    for (const finding of serious.slice(0, 8)) lines.push(`- ${escaped(finding.criterion ?? finding.id)}${finding.location ? `, ${escaped(finding.location)}` : ''}: ${escaped(finding.evidence ?? finding.message)}${finding.fix ? ` Исправить: ${escaped(finding.fix)}` : ''}`);
    if (serious.length > 8) lines.push(`- Ещё ${serious.length - 8} замечаний — в JSON-артефактах.`);
    if (warnings.length) lines.push(`- Предупреждения: ${warnings.length}; подробности в артефактах проверок и ревью.`);
    for (const blocker of plan?.blockers ?? []) lines.push(`- Блокер плана: ${escaped(blocker)}`);
    for (const limitation of execution?.limitations ?? []) lines.push(`- Ограничение: ${escaped(limitation)}`);
  }
  if (executionStage && noExecutionEvidence) lines.push('', '**Доказательств успешного выполнения недостаточно: нет наблюдаемой успешно завершённой проверки.**');
  lines.push('', usageSummary(telemetry), '', `Решение: ${blocked ? 'изучить блокеры и вернуть задачу на доработку.' : executionStage ? 'проверить итоговый diff и принять либо вернуть результат.' : 'согласовать сохранённую версию плана либо вернуть замечания.'}`, '', 'Артефакты:', '');
  const artifacts = [
    ['run.json', 'Метаданные запуска'], ['task.json', 'Исходная задача'], ['sources.json', 'Снимок исходных материалов'], ['plan.json', 'План'],
    [executionStage ? 'checks-result.json' : 'checks-plan.json', 'Проверки текущего этапа'],
    ['document-checks.json', 'Проверки документов'], ['task-checks.json', 'Выполненные команды'],
  ];
  for (const review of allReviews) if (review.artifacts?.output) artifacts.push([review.artifacts.output, `Ревью: ${review.role ?? 'reviewer'}`]);
  for (const [filename, label] of artifacts) if (existsSync(path.resolve(runDir, filename))) lines.push(`- [${label}](${relativeLink(runDir, filename)})`);
  if (!artifacts.some(([filename]) => existsSync(path.resolve(runDir, filename)))) lines.push('- Файлы артефактов пока отсутствуют.');
  return `${redact(lines.join('\n'))}\n`;
}

export async function saveReport(options, filename = 'report.md') {
  await fs.mkdir(options.runDir, { recursive: true });
  const target = path.join(options.runDir, filename);
  await fs.writeFile(target, renderReport(options));
  return target;
}
