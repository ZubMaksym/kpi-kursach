import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { createWriteStream, mkdirSync, WriteStream } from 'node:fs';
import { join } from 'node:path';
import { PrismaModule, PrismaService } from './prisma';
import { Settings } from './settings';

type AuditEvent =
  | 'auth.register' | 'auth.login' | 'auth.login_denied' | 'auth.logout'
  | 'auth.reset' | 'auth.reset_mail_failed' | 'auth.verification_mail_failed' | 'user.deleted'
  | 'room.created' | 'room.calendar_failed' | 'room.calendar_compensation_failed' | 'room.invite_failed'
  | 'room.muted' | 'room.kicked' | 'room.ended' | 'room.deleted' | 'room.cleanup_failed' | 'room.media_failed'
  | 'room.attendance_checkpoint_failed' | 'room.interview_checkpoint_failed'
  | 'room.moderator_granted' | 'room.moderator_removed'
  | 'signal.connection_failed' | 'signal.upstream_failed' | 'http.request_failed';

@Injectable()
export class Audit implements OnModuleDestroy {
  private stream?: WriteStream;
  private readonly pending: { occurredAt: Date; event: AuditEvent; status?: number }[] = [];
  private draining?: Promise<void>;
  private reportedDatabaseError = false;

  constructor(settings: Settings, private readonly db: PrismaService) {
    try {
      mkdirSync(settings.logDir, { recursive: true, mode: 0o700 });
      this.stream = createWriteStream(join(settings.logDir, 'backend.log'), {
        flags: 'a', mode: 0o600,
      });
      this.stream.on('error', () => console.error('Could not write the backend audit log.'));
    } catch {
      console.error('Could not create the backend audit log.');
    }
  }

  write(event: AuditEvent, status?: number) {
    const occurredAt = new Date();
    const line = JSON.stringify({ timestamp: occurredAt.toISOString(), event, status });
    if (this.stream?.writable && !this.stream.writableNeedDrain) this.stream.write(line + '\n');
    if (this.pending.length >= 4096) {
      this.reportDatabaseError();
      return;
    }
    this.pending.push({ occurredAt, event, status });
    if (!this.draining) this.draining = this.drain();
  }

  private async drain() {
    try {
      while (this.pending.length) {
        const data = this.pending.splice(0, 128);
        try {
          await this.db.auditEntry.createMany({ data });
          this.reportedDatabaseError = false;
        } catch {
          // The file sink stays independent when the database is unavailable.
          this.reportDatabaseError();
        }
      }
    } finally {
      this.draining = undefined;
    }
  }

  private reportDatabaseError() {
    if (this.reportedDatabaseError) return;
    console.error('Could not persist all audit events to PostgreSQL.');
    this.reportedDatabaseError = true;
  }

  async onModuleDestroy() {
    await this.draining;
    if (this.stream?.writable) {
      await new Promise<void>((resolve) => this.stream?.end(resolve));
    }
  }
}

@Global()
@Module({ imports: [PrismaModule], providers: [Audit], exports: [Audit] })
export class AuditModule {}
