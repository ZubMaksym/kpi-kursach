import { Global, Injectable, Module } from '@nestjs/common';
import { EventEmitter } from 'node:events';

export type Revocation = { sessionIds: string[] } | { code: string; memberId?: string };

@Injectable()
export class TransportEvents extends EventEmitter<{
  revoked: [Revocation];
  mediaPermissions: [code: string, memberId: string, reconnect: boolean];
  chat: [code: string, message: unknown];
}> {}

@Global()
@Module({ providers: [TransportEvents], exports: [TransportEvents] })
export class TransportEventsModule {}
