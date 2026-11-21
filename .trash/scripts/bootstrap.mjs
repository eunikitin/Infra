import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDagu } from '../lib/dagu.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const binary = await ensureDagu(root);
  console.log(`Dagu ready: ${binary}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
