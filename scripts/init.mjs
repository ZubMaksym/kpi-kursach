import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const example = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
const env = example.replaceAll('__GENERATE__', () => randomBytes(32).toString('hex'));
try {
  await writeFile(new URL('../.env', import.meta.url), env, { flag: 'wx', mode: 0o600 });
  console.log('Створено .env з окремими випадковими секретами.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Залишено наявний .env без змін.');
}
