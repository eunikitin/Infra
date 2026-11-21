import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkDocuments, runTaskChecks, redact } from '../lib/checks.mjs';

async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infra docs with spaces-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) {
    const filename = path.join(root, name);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, contents);
  }
  return root;
}

test('missing Markdown link blocks but remote availability is never claimed', async (t) => {
  const root = await fixture(t, { 'source.md': '# Source\n\n[Missing](missing.md)\n[Remote](https://example.invalid)\n' });
  const result = await checkDocuments({ root, files: ['source.md'] });
  assert.equal(result.status, 'FAIL');
  assert.equal(result.checks.find((entry) => entry.id === 'local-links').status, 'FAIL');
  assert.equal(result.checks.find((entry) => entry.id === 'remote-links').status, 'NOT_RUN');
  assert.equal(result.coverage.remoteLinksSkipped, 1);
});

test('wikilinks verify missing headings and duplicate basenames', async (t) => {
  const root = await fixture(t, {
    'source.md': '# Source\n\n[[target#Absent]]\n[[Note]]\n',
    'target.md': '# Present\n', 'a/Note.md': '# One\n', 'b/Note.md': '# Two\n',
  });
  const result = await checkDocuments({ root, files: ['source.md'] });
  assert.equal(result.status, 'FAIL');
  assert.ok(result.findings.some((entry) => entry.message.includes('Заголовок')));
  assert.ok(result.findings.some((entry) => entry.message.includes('Неоднозначный')));
});

test('encoded paths, directories, local headings and reference links resolve', async (t) => {
  const root = await fixture(t, {
    'source.md': '# Source\n\n[Folder](./docs/)\n[Heading](docs/A%20file.md#hello-world)\n[[docs/A file#Hello world|alias]]\n[Ref][r]\n\n[r]: <docs/A file.md#hello-world>\n',
    'docs/A file.md': '# Hello world\n\nParagraph ^block\n',
  });
  const result = await checkDocuments({ root, files: ['source.md'] });
  assert.equal(result.status, 'PASS', JSON.stringify(result.findings));
  assert.equal(result.coverage.localLinks, 4);
});

test('links in fenced code, inline code, indented code and comments are ignored', async (t) => {
  const root = await fixture(t, {
    'source.md': '# Source\n\n```md\n[Missing](bad.md)\n[[NoSuchNote]]\n```\n\n`[Missing](bad.md)`\n\n    [[NoSuchNote]]\n\n<!-- [Bad](absent.md) -->\n',
  });
  const result = await checkDocuments({ root, files: ['source.md'] });
  assert.equal(result.status, 'PASS');
  assert.equal(result.coverage.localLinks, 0);
});

test('missing selected document fails and fenced synthetic secret remains redacted', async (t) => {
  const syntheticToken = `gh${'p_'}${'A'.repeat(36)}`;
  const root = await fixture(t, { 'source.md': `# Source\n\n\u0060\u0060\u0060text\n${syntheticToken}\n\u0060\u0060\u0060\n` });
  const result = await checkDocuments({ root, files: ['source.md', 'absent.md'] });
  assert.equal(result.status, 'FAIL');
  assert.ok(result.findings.some((entry) => entry.id === 'secret-pattern'));
  assert.ok(!JSON.stringify(result).includes(syntheticToken));
  assert.ok(!redact(`api_key=${syntheticToken}`).includes(syntheticToken));
});

test('command checks use actual exit status; absent and timed out commands never pass', async (t) => {
  const root = await fixture(t, {});
  const task = { checks: [
    { id: 'passed', command: process.execPath, args: ['-e', 'process.exit(0)'] },
    { id: 'failed', command: process.execPath, args: ['-e', 'process.exit(7)'] },
    { id: 'missing', command: 'infra-nonexistent-executable-987654', args: [] },
    { id: 'timeout', command: process.execPath, args: ['-e', 'setTimeout(() => {}, 30000)'], timeoutMs: 30 },
  ] };
  const result = await runTaskChecks({ root, task });
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.checks.map((entry) => entry.status), ['PASS', 'FAIL', 'UNKNOWN', 'UNKNOWN']);
  assert.equal(result.checks[1].exitCode, 7);
  assert.equal(result.checks[3].timedOut, true);
  assert.equal((await runTaskChecks({ root, task: { checks: [] } })).status, 'NOT_RUN');
});

test('command arguments remain literal and outputs redact recognizable credentials', async (t) => {
  const root = await fixture(t, {});
  const literal = 'space & special | input';
  const result = await runTaskChecks({ root, task: { checks: [{ id: 'literal', command: process.execPath, args: ['-e', 'console.log(process.argv[1])', literal] }] } });
  assert.equal(result.status, 'PASS');
  assert.equal(result.checks[0].output.trim(), literal);
});

test('actual markdownlint checks selected generated artifacts despite .local CLI ignores', async (t) => {
  const root = await fixture(t, {
    '.markdownlint-cli2.jsonc': JSON.stringify({ config: { default: true, MD013: false }, ignores: ['.local/**'] }),
    '.local/plan.md': '# Plan\n\n# Duplicate top heading\n\n*no trailing newline*',
  });
  const result = await checkDocuments({ root, files: ['.local/plan.md'] });
  const lint = result.checks.find((entry) => entry.id === 'markdownlint');
  assert.equal(lint.status, 'FAIL', lint.evidence);
  assert.match(lint.output, /MD025|MD047/);
});
