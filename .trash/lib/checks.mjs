import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ignoredDirectories = new Set(['.git', '.local', '.tools', 'node_modules']);
const secretPatterns = [
  { id: 'private-key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { id: 'github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { id: 'openai-token', pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g },
];

export function redact(text = '') {
  let result = String(text);
  for (const { id, pattern } of secretPatterns) result = result.replace(pattern, `[REDACTED:${id}]`);
  return result.replace(/(\b(?:authorization|api[_-]?key|password|secret|token)\b\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/gi, '$1[REDACTED]');
}

const slash = (value) => value.split(path.sep).join('/');
const exists = async (filename) => { try { return await fs.stat(filename); } catch { return null; } };
const decode = (value) => { try { return decodeURIComponent(value); } catch { return value; } };
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const blank = (value) => value.replace(/[^\r\n]/g, ' ');

function withoutCode(text, inline = true) {
  let fence = null;
  let result = text.split(/(?<=\n)/).map((line) => {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!fence && match) { fence = match[1]; return blank(line); }
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line.trimEnd())) fence = null;
      return blank(line);
    }
    if (/^(?: {4}|\t)/.test(line)) return blank(line);
    return line;
  }).join('');
  result = result.replace(/<!--[\s\S]*?-->/g, blank);
  return inline ? result.replace(/(`+)([\s\S]*?)\1/g, blank) : result;
}

function slug(value) {
  return value.trim().toLowerCase().replace(/<[^>]*>/g, '').replace(/[\p{P}\p{S}]/gu, (character) => '-_'.includes(character) ? character : '').replace(/\s/g, '-');
}

function headings(text) {
  const clean = withoutCode(text, false);
  const result = new Set();
  const counts = new Map();
  const lines = clean.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const atx = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[index]);
    const setext = index + 1 < lines.length && /^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1]) && lines[index].trim();
    if (!atx && !setext) continue;
    const heading = (atx?.[1] ?? lines[index]).replace(/[*_~`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
    const base = slug(heading);
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    result.add(count ? `${base}-${count}` : base);
    result.add(heading.toLowerCase());
  }
  for (const match of clean.matchAll(/(?:^|\s)\^([\w-]+)\s*$/gm)) result.add(`^${match[1]}`);
  for (const match of clean.matchAll(/<(?:a|span)\b[^>]*\bid=["']([^"']+)["'][^>]*>/gi)) result.add(match[1]);
  return result;
}

function markdownLinks(text) {
  const clean = withoutCode(text);
  const definitions = new Map();
  for (const match of clean.matchAll(/^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))/gm)) {
    definitions.set(match[1].trim().toLowerCase(), match[2] ?? match[3]);
  }
  const result = [];
  for (const match of clean.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]|!\[\[([^\]\n]+)\]\]/g)) {
    result.push({ kind: 'wiki', target: (match[1] ?? match[2]).split('|')[0].trim(), index: match.index });
  }
  for (let index = 0; index < clean.length; index++) {
    if (clean[index] !== '[' || clean[index - 1] === '\\' || clean[index + 1] === '[' || clean[index - 1] === '[') continue;
    let end = index + 1;
    let depth = 1;
    for (; end < clean.length; end++) {
      if (clean[end - 1] === '\\') continue;
      if (clean[end] === '[') depth++;
      else if (clean[end] === ']' && --depth === 0) break;
    }
    if (end >= clean.length || clean[end + 1] === ':') continue;
    const label = clean.slice(index + 1, end);
    if (clean[end + 1] === '(') {
      let cursor = end + 2;
      while (/\s/.test(clean[cursor] ?? '') && cursor < clean.length) cursor++;
      let target = '';
      if (clean[cursor] === '<') {
        const close = clean.indexOf('>', cursor + 1);
        if (close !== -1) target = clean.slice(cursor + 1, close);
      } else {
        let parentheses = 0;
        for (; cursor < clean.length; cursor++) {
          const character = clean[cursor];
          if (character === '\\' && cursor + 1 < clean.length) { target += clean[++cursor]; continue; }
          if (character === '(') parentheses++;
          if (character === ')' && parentheses-- === 0) break;
          if (/\s/.test(character) && parentheses === 0) break;
          target += character;
        }
      }
      if (target) result.push({ kind: 'markdown', target, index });
    } else if (clean[end + 1] === '[') {
      const close = clean.indexOf(']', end + 2);
      if (close !== -1) {
        const key = (clean.slice(end + 2, close) || label).trim().toLowerCase();
        result.push({ kind: 'markdown', target: definitions.get(key), unresolved: key, index });
        end = close;
      }
    } else if (definitions.has(label.trim().toLowerCase())) {
      result.push({ kind: 'markdown', target: definitions.get(label.trim().toLowerCase()), index });
    }
    index = end;
  }
  return result;
}

async function markdownFiles(root) {
  const result = [];
  async function visit(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) await visit(path.join(directory, entry.name));
      else if (entry.isFile() && /\.md$/i.test(entry.name)) result.push(path.join(directory, entry.name));
    }
  }
  await visit(root);
  return result;
}

async function resolveWiki(root, source, target, catalog) {
  if (!target) return { filename: source };
  const withExtension = /\.[^/\\.]+$/.test(target) ? target : `${target}.md`;
  if (!/[\\/]/.test(target)) {
    const matches = catalog.filter((entry) => path.basename(entry).toLowerCase() === withExtension.toLowerCase());
    if (matches.length > 1) return { error: `Неоднозначный wikilink: ${matches.map((entry) => slash(path.relative(root, entry))).join(', ')}` };
    if (matches.length === 1) return { filename: matches[0] };
  }
  const candidates = [...new Set([path.resolve(path.dirname(source), withExtension), path.resolve(root, withExtension)])];
  for (const candidate of candidates) if (await exists(candidate)) return { filename: candidate };
  return { error: 'Цель wikilink не существует' };
}

/** Local checks are deterministic. Remote availability and semantic correctness are not inferred. */
export async function checkDocuments({ root, files, runDir } = {}) {
  root = path.resolve(root ?? process.cwd());
  const catalog = await markdownFiles(root);
  const selected = [...new Set((files ?? catalog).map((filename) => path.resolve(root, filename)))];
  const checks = [];
  const findings = [];
  let remoteCount = 0;
  let localCount = 0;
  const add = (id, message, filename, line, severity = 'error') => findings.push({ id, severity, message: redact(message), location: `${slash(path.relative(root, filename))}:${line}` });
  for (const filename of selected) {
    let source;
    try { source = await fs.readFile(filename, 'utf8'); }
    catch (error) { add('document-readable', `Документ недоступен: ${error.code ?? error.message}`, filename, 1); continue; }
    for (const { id, pattern } of secretPatterns) {
      for (const match of source.matchAll(pattern)) add('secret-pattern', `Потенциальный секрет (${id}); значение скрыто`, filename, lineAt(source, match.index));
    }
    for (const link of markdownLinks(source)) {
      const line = lineAt(source, link.index);
      if (!link.target) { add('local-links', `Не определена ссылка [${link.unresolved}]`, filename, line); continue; }
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link.target) && !/^(?:file:|[a-z]:[\\/])/i.test(link.target)) { remoteCount++; continue; }
      localCount++;
      const hash = link.target.indexOf('#');
      const fragment = hash < 0 ? '' : decode(link.target.slice(hash + 1));
      let target = decode((hash < 0 ? link.target : link.target.slice(0, hash)).split('?')[0]);
      let resolved;
      if (link.kind === 'wiki') resolved = await resolveWiki(root, filename, target, catalog);
      else {
        if (target.startsWith('file:')) { try { target = fileURLToPath(target); } catch { add('local-links', 'Некорректный file URL', filename, line); continue; } }
        resolved = { filename: target ? path.resolve(path.dirname(filename), target) : filename };
      }
      if (resolved.error) { add('local-links', `${resolved.error}: ${link.target}`, filename, line); continue; }
      const stat = await exists(resolved.filename);
      if (!stat) { add('local-links', `Цель ссылки не существует: ${link.target}`, filename, line); continue; }
      if (fragment) {
        if (stat.isDirectory() || !/\.md$/i.test(resolved.filename)) { add('local-links', `Фрагмент нельзя проверить для этой цели: ${link.target}`, filename, line); continue; }
        const anchors = headings(await fs.readFile(resolved.filename, 'utf8'));
        if (!anchors.has(fragment.toLowerCase()) && !(link.kind === 'wiki' && anchors.has(slug(fragment)))) add('local-links', `Заголовок или блок не найден: ${link.target}`, filename, line);
      }
    }
  }
  const linkFailures = findings.filter((finding) => ['local-links', 'document-readable'].includes(finding.id));
  checks.push({ id: 'local-links', status: selected.length && !linkFailures.length ? 'PASS' : selected.length ? 'FAIL' : 'NOT_RUN', evidence: `${selected.length} документов; ${localCount} локальных ссылок; ${linkFailures.length} ошибок. Внешние адреса не запрашивались.` });
  checks.push({ id: 'remote-links', status: 'NOT_RUN', evidence: `${remoteCount} внешних ссылок пропущено; сетевой checker в этот прототип не включён.` });
  const secrets = findings.filter((finding) => finding.id === 'secret-pattern');
  checks.push({ id: 'secret-patterns', status: selected.length && !secrets.length ? 'PASS' : selected.length ? 'FAIL' : 'NOT_RUN', evidence: `${selected.length} документов, ${secrets.length} совпадений. Ограниченный встроенный детектор известных форматов; Gitleaks и история Git не проверялись.` });
  try {
    if (!selected.length) throw Object.assign(new Error('Список документов пуст.'), { code: 'NO_DOCUMENTS' });
    // Use the public library API from markdownlint-cli2's dependency. Explicit files bypass
    // CLI glob ignores so generated plans under .local are actually checked too.
    const { lint } = await import('markdownlint/promise');
    const configFile = path.join(root, '.markdownlint-cli2.jsonc');
    const config = await exists(configFile) ? JSON.parse(await fs.readFile(configFile, 'utf8')).config : { default: true, MD013: false };
    const readableFiles = selected.filter((filename) => !findings.some((finding) => finding.id === 'document-readable' && finding.location.startsWith(`${slash(path.relative(root, filename))}:`)));
    if (!readableFiles.length) throw Object.assign(new Error('Нет доступных документов.'), { code: 'NO_DOCUMENTS' });
    const result = await lint({ files: readableFiles, config });
    const output = Object.entries(result).flatMap(([filename, errors]) => errors.map((error) => `${slash(path.relative(root, filename))}:${error.lineNumber} ${error.ruleNames.join('/')} ${error.errorDescription}${error.errorDetail ? `: ${error.errorDetail}` : ''}`));
    const status = output.length ? 'FAIL' : 'PASS';
    checks.push({ id: 'markdownlint', status, blocking: false, evidence: `${readableFiles.length} явно выбранных документов проверено библиотекой markdownlint, ${output.length} замечаний оформления. На первом этапе замечания стиля не блокируют существующую документацию.`, output: redact(output.join('\n')) });
    if (status !== 'PASS') findings.push({ id: 'markdownlint', severity: 'warning', message: 'Есть замечания оформления Markdown; подробности в результате проверки.' });
  } catch (error) {
    checks.push({ id: 'markdownlint', status: error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'NO_DOCUMENTS' ? 'NOT_RUN' : 'UNKNOWN', blocking: false, evidence: `Markdownlint не выполнен: ${redact(error.code ?? error.message)}` });
  }
  const vale = await findExecutable(process.platform === 'win32' ? 'vale.exe' : 'vale', root);
  if (selected.length && vale && await exists(path.join(root, '.vale.ini'))) {
    const lint = await runCommand({ command: vale, args: ['--output=JSON', ...selected], cwd: root, timeoutMs: 30_000 });
    checks.push({ id: 'vale', status: lint.exitCode === 0 ? 'PASS' : lint.exitCode === 1 ? 'FAIL' : 'UNKNOWN', blocking: false, evidence: 'Vale выполнен с локальными правилами; замечания стиля не блокируют первый этап.', output: lint.output, exitCode: lint.exitCode });
  } else checks.push({ id: 'vale', status: 'NOT_RUN', blocking: false, evidence: 'Vale не установлен или нет конфигурации; смысл текста проверяет отдельный reviewer.' });
  const result = { status: !selected.length || checks.some((check) => check.blocking !== false && check.status === 'FAIL') ? 'FAIL' : 'PASS', checks, findings, coverage: { files: selected.map((filename) => slash(path.relative(root, filename))), localLinks: localCount, remoteLinksSkipped: remoteCount } };
  if (runDir) { await fs.mkdir(runDir, { recursive: true }); await fs.writeFile(path.join(runDir, 'document-checks.json'), `${JSON.stringify(result, null, 2)}\n`); }
  return result;
}

async function findExecutable(command, cwd) {
  if (path.isAbsolute(command) || /[\\/]/.test(command)) return await exists(path.resolve(cwd, command)) ? path.resolve(cwd, command) : null;
  const extensions = process.platform === 'win32' && !path.extname(command) ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  const directories = [path.join(cwd, '.tools', path.basename(command, path.extname(command))), ...(process.env.PATH ?? '').split(path.delimiter)];
  for (const directory of directories) for (const extension of extensions) {
    const candidate = path.join(directory, `${command}${extension}`);
    if ((await exists(candidate))?.isFile()) return candidate;
  }
  return null;
}

export async function runCommand({ command, args = [], cwd, timeoutMs = 120_000 }) {
  let executable = await findExecutable(command, cwd);
  if (!executable) return { exitCode: null, error: 'COMMAND_NOT_FOUND', timedOut: false, output: `Команда не найдена: ${redact(command)}` };
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable)) {
    // npm's shim launches this JS file. Run it directly without cmd.exe or argument interpolation.
    const name = path.basename(executable).toLowerCase();
    const npmCli = ['npm.cmd', 'npx.cmd'].includes(name) ? path.join(path.dirname(executable), 'node_modules', 'npm', 'bin', name === 'npm.cmd' ? 'npm-cli.js' : 'npx-cli.js') : null;
    if (!npmCli || !await exists(npmCli)) return { exitCode: null, error: 'UNSUPPORTED_CMD_SHIM', timedOut: false, output: 'Для .cmd/.bat укажите исполняемый .exe либо node и путь JS-скрипта; shell не запускается.' };
    args = [npmCli, ...args]; executable = process.execPath;
  }
  const started = Date.now();
  return new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    let error = null;
    let settled = false;
    const child = spawn(executable, args, { cwd, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const append = (chunk) => { output = `${output}${chunk}`.slice(-1_000_000); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { shell: false, windowsHide: true, stdio: 'ignore' });
        killer.on('error', () => child.kill('SIGKILL'));
      } else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
    }, Math.max(1, Math.min(timeoutMs, 3_600_000)));
    const finish = (exitCode) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ exitCode, timedOut, error, durationMs: Date.now() - started, output: redact(output) }); };
    child.on('error', (failure) => { error = failure.code ?? failure.message; finish(null); });
    child.on('close', finish);
  });
}

export async function runTaskChecks({ root, workspace, task, runDir }) {
  const checks = [];
  const findings = [];
  const commands = task.checks ?? [];
  for (const check of commands) {
    const result = await runCommand({ command: check.command, args: check.args ?? [], cwd: workspace ?? root, timeoutMs: check.timeoutMs ?? (task.limits?.agent_timeout_seconds ?? 120) * 1000 });
    const status = result.timedOut || result.error || result.exitCode === null ? 'UNKNOWN' : result.exitCode === 0 ? 'PASS' : 'FAIL';
    const evidence = result.timedOut ? 'Timeout: проверка не завершена.' : result.error ? `Проверка не выполнена: ${result.error}` : `Наблюдаемый exit code: ${result.exitCode}.`;
    checks.push({ id: check.id, status, evidence, command: check.command, args: check.args ?? [], ...result });
    if (status !== 'PASS') findings.push({ id: check.id, severity: 'error', message: evidence });
  }
  const result = { status: checks.length === 0 ? 'NOT_RUN' : checks.every((check) => check.status === 'PASS') ? 'PASS' : 'FAIL', checks, findings };
  if (runDir) { await fs.mkdir(runDir, { recursive: true }); await fs.writeFile(path.join(runDir, 'task-checks.json'), `${JSON.stringify(result, null, 2)}\n`); }
  return result;
}
