import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReport } from '../lib/report.mjs';

const task = { id: 'example', goal: 'Проверяемая цель', acceptance_criteria: [{ id: 'AC1', description: 'Поведение работает' }], checks: [{ id: 'test', command: 'node', args: [] }] };
const plan = { summary: 'Добавить проверку', blockers: [] };
const reviews = [{ role: 'goals', verdict: 'PASS', summary: 'Критерий учтён', findings: [], criteria: [{ id: 'AC1', status: 'PASS', evidence: 'Описан шаг проверки' }] }];

test('planning report calls acceptance coverage a plan, not executed success', () => {
  const report = renderReport({ task, plan, reviews, stage: 'plan', checks: { checks: [] } });
  assert.match(report, /Покрыт планом/);
  assert.match(report, /Выполнение задачи.*не подтверждены/);
  assert.match(report, /План готов к рассмотрению/);
  assert.match(report, /NOT_RUN: результатов проверок нет/);
});

test('unknown telemetry does not become zero usage or free work', () => {
  const report = renderReport({ task, plan, reviews, telemetry: { usage: { input_tokens: null, output_tokens: null }, agent_calls: 2 } });
  assert.match(report, /Токены: неизвестно/);
  assert.match(report, /Стоимость: неизвестно/);
  assert.doesNotMatch(report, /Токены: 0|\$0/);
});

test('failed observed command blocks a result even when all reviewers approve', () => {
  const report = renderReport({ task, plan, reviews, stage: 'result', execution: { summary: 'Автор заявил об успехе' }, checks: { checks: [{ id: 'test', status: 'FAIL', exitCode: 7, evidence: 'exit 7' }] } });
  assert.match(report, /Требуется доработка/);
  assert.match(report, /test: FAIL/);
  assert.doesNotMatch(report, /Готово к приёмке человеком/);
});

test('not-run command and missing review criteria cannot look accepted', () => {
  const report = renderReport({ task, plan, reviews: [{ ...reviews[0], criteria: [] }], stage: 'result', checks: { checks: [{ id: 'test', status: 'NOT_RUN', evidence: 'не запускали' }] } });
  assert.match(report, /Требуется доработка/);
  assert.match(report, /Доказательств успешного выполнения недостаточно/);
  assert.match(report, /AC1.*NOT_RUN/);
});

test('mock state is prominently identified and blocker details are deduplicated', () => {
  const finding = { id: 'same', criterion: 'AC1', severity: 'blocker', location: 'a.md:1', evidence: 'Нет шага проверки', fix: 'Добавить шаг' };
  const report = renderReport({ task, plan, reviews: [{ ...reviews[0], findings: [finding, finding] }], telemetry: { mock: true } });
  assert.match(report, /# MOCK/);
  assert.match(report, /Демонстрационный режим/);
  assert.equal(report.match(/Нет шага проверки/g).length, 1);
});
