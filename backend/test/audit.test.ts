import 'reflect-metadata';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Audit } from '../src/audit/audit.service';
import type { PrismaService } from '../src/database/prisma.service';
import type { Settings } from '../src/config/settings';

test('audit drains SQL batches and preserves the file when one batch fails', async t => {
  const logDir = await mkdtemp(join(tmpdir(), 'conference-audit-'));
  t.after(() => rm(logDir, { recursive: true, force: true }));
  const stored: { occurredAt: Date; event: string; status?: number }[] = [];
  let writes = 0;
  const db = { auditEntry: {
    async createMany({ data }: { data: typeof stored }) {
      if (++writes === 1) throw new Error('Database unavailable.');
      stored.push(...data);
    },
  } };
  const warning = t.mock.method(console, 'error', () => {});
  const audit = new Audit({ logDir } as Settings, db as unknown as PrismaService);
  audit.write('auth.login_denied', 401);
  audit.write('auth.login');
  audit.write('room.created');
  await audit.onModuleDestroy();

  const lines = (await readFile(join(logDir, 'backend.log'), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line) as { timestamp: string; event: string; status?: number });
  assert.deepEqual(lines.map(line => line.event), ['auth.login_denied', 'auth.login', 'room.created']);
  assert.equal(lines[0].status, 401);
  assert.deepEqual(stored.map(row => [row.occurredAt.toISOString(), row.event]),
    lines.slice(1).map(line => [line.timestamp, line.event]));
  assert.equal(warning.mock.callCount(), 1);
});
