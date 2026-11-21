import { readFile, writeFile, rename, mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
export async function readJson(file) { return JSON.parse(await readFile(file, 'utf8')); }
export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, file);
}
export async function exists(file) { try { await stat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
export function within(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}
export async function projectFile(root, relative) {
  if (path.isAbsolute(relative)) throw new Error(`Expected a project-relative path: ${relative}`);
  const candidate = path.resolve(root, relative);
  if (!within(root, candidate)) throw new Error(`Path outside project: ${relative}`);
  const resolved = await realpath(candidate);
  if (!within(await realpath(root), resolved)) throw new Error(`Symlink outside project: ${relative}`);
  return resolved;
}
export function command(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}
export async function git(root, args) {
  const result = await command('git', ['-C', root, ...args]);
  if (result.code !== 0) throw new Error(result.stderr || `git ${args[0]} failed`);
  return result.stdout;
}
export async function snapshotSources(root, task) {
  const result = [];
  for (const relative of task.sources) {
    const file = await projectFile(root, relative);
    const info = await stat(file);
    if (!info.isFile() || info.size > 256 * 1024) throw new Error(`Source must be a file <=256 KB: ${relative}`);
    const content = await readFile(file, 'utf8');
    result.push({ path: relative.replaceAll('\\', '/'), sha256: hash(content), content });
  }
  return result;
}
