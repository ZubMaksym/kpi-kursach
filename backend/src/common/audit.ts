import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { createWriteStream, mkdirSync, WriteStream } from 'node:fs';
import { join } from 'node:path';
import { Settings } from './settings';

type AuditEvent =
  | 'auth.register' | 'auth.login' | 'auth.login_denied' | 'auth.logout'
  | 'auth.reset' | 'auth.reset_mail_failed' | 'user.deleted'
  | 'room.created' | 'room.calendar_failed' | 'room.calendar_compensation_failed' | 'room.invite_failed'
  | 'room.muted' | 'room.kicked' | 'room.ended' | 'room.deleted' | 'room.cleanup_failed' | 'room.media_failed'
  | 'signal.connection_failed' | 'signal.upstream_failed' | 'http.request_failed';

@Injectable()
export class Audit implements OnModuleDestroy {
  private stream?: WriteStream;

  constructor(settings: Settings) {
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
    const line = JSON.stringify({ timestamp: new Date().toISOString(), event, status });
    if (this.stream?.writable && !this.stream.writableNeedDrain) this.stream.write(line + '\n');
  }

  async onModuleDestroy() {
    if (this.stream?.writable) {
      await new Promise<void>((resolve) => this.stream?.end(resolve));
    }
  }
}

@Global()
@Module({ providers: [Audit], exports: [Audit] })
export class AuditModule {}
