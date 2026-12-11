import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Audit } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';

type Attendance = { id: string; userId: string; startedAt: Date };
type ClosedAttendance = Attendance & { observedUntil: Date };

@Injectable()
export class AttendanceService implements OnModuleInit, OnModuleDestroy {
  private readonly active = new Map<object, Attendance>();
  private readonly closed = new Map<string, ClosedAttendance>();
  private checkpointTimer?: NodeJS.Timeout;
  private pending: Promise<void> = Promise.resolve();
  private shuttingDown = false;

  constructor(private readonly db: PrismaService, private readonly audit: Audit) {}

  onModuleInit() {
    this.checkpointTimer = setInterval(() => {
      void this.checkpoint().catch(() => this.audit.write('room.attendance_checkpoint_failed'));
    }, 15000).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.checkpointTimer);
    this.shuttingDown = true;
    for (const connection of this.active.keys()) this.leave(connection);
    await this.checkpoint().catch(() => this.audit.write('room.attendance_checkpoint_failed'));
  }

  join(connection: object, userId: string) {
    if (this.shuttingDown || this.active.has(connection)) return;
    this.active.set(connection, { id: randomUUID(), userId, startedAt: new Date() });
  }

  leave(connection: object) {
    const interval = this.active.get(connection);
    if (!interval) return;
    this.active.delete(connection);
    this.closed.set(interval.id, { ...interval, observedUntil: new Date() });
  }

  async attendedSeconds(userId: string) {
    await this.checkpoint(userId);
    // Union overlapping connections for the same account, including connections to different rooms.
    const [{ seconds }] = await this.db.$queryRaw<[{ seconds: bigint }]>`
      SELECT COALESCE(FLOOR(EXTRACT(EPOCH FROM SUM(upper(period) - lower(period)))), 0)::bigint AS seconds
      FROM unnest((
        SELECT range_agg(tsrange("startedAt", "observedUntil"))
        FROM "AttendanceInterval"
        WHERE "userId" = ${userId}::uuid AND "observedUntil" > "startedAt"
      )) AS periods(period)
    `;

    return Number(seconds);
  }

  private checkpoint(userId?: string) {
    const run = this.pending.then(async () => {
      const observedUntil = new Date();
      const closed = [...this.closed.values()].filter(entry => !userId || entry.userId === userId);
      const active = [...this.active.values()].filter(entry => !userId || entry.userId === userId);
      const intervals = [...closed, ...active.map(entry => ({ ...entry, observedUntil }))];
      if (!intervals.length) return;

      // Persist only observed time, so a crash cannot keep a user's attendance running.
      await this.db.$executeRaw`
        INSERT INTO "AttendanceInterval" ("id", "userId", "startedAt", "observedUntil")
        SELECT entry.id, entry.account, entry.started, entry.observed
        FROM (VALUES ${Prisma.join(intervals.map(entry => Prisma.sql`
          (${entry.id}::uuid, ${entry.userId}::uuid, ${entry.startedAt}::timestamp, ${entry.observedUntil}::timestamp)
        `))}) AS entry(id, account, started, observed)
        JOIN "User" AS account ON account.id = entry.account
        WHERE entry.observed > entry.started
        ON CONFLICT ("id") DO UPDATE SET "observedUntil" =
          GREATEST("AttendanceInterval"."observedUntil", EXCLUDED."observedUntil")
      `;
      for (const { id } of closed) this.closed.delete(id);
    });
    this.pending = run.catch(() => {});

    return run;
  }
}
