import {
  BadRequestException, ForbiddenException, HttpException, HttpStatus, NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer,
  type OnGatewayConnection, type OnGatewayDisconnect, type OnGatewayInit,
} from '@nestjs/websockets';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { Audit } from '../common/audit';
import { errorMessage } from '../common/http-errors';
import { uuidPattern } from '../common/input';
import { Settings } from '../common/settings';
import { type Revocation, TransportEvents } from '../common/transport-events';
import { ChatService } from '../room/chat.service';
import { LiveKitService, type MediaSource } from '../room/livekit.service';
import { type AdmittedMember, RoomAccess } from '../room/room-access';
import { RoomService } from '../room/room.service';

type Participant = { id: string; name: string; isHost: boolean; mic: boolean; camera: boolean };
type SocketData = {
  credentials?: ReturnType<RoomAccess['verify']>;
  participant?: Participant;
  rate?: { until: number; count: number };
  pending?: number;
  expiry?: NodeJS.Timeout;
};
type RoomSocket = Socket<any, any, any, SocketData>;
type Action = (actor: AdmittedMember) => unknown | Promise<unknown>;

@WebSocketGateway({ path: '/socket.io', maxHttpBufferSize: 16384, destroyUpgrade: false })
export class SignalingGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  private server!: Server<any, any, any, SocketData>;
  private readonly recordingTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly settings: Settings,
    private readonly access: RoomAccess,
    private readonly rooms: RoomService,
    private readonly chat: ChatService,
    private readonly livekit: LiveKitService,
    private readonly audit: Audit,
    private readonly events: TransportEvents,
  ) {}

  private readonly broadcastChat = (code: string, message: unknown) => {
    this.server.to(channel(code)).emit('chat:message', message);
  };

  private readonly revoke = (request: Revocation) => {
    const changed = new Set<string>();
    for (const socket of this.server.sockets.sockets.values()) {
      const credentials = socket.data.credentials;
      if (!credentials) continue;
      const matches = 'code' in request
        ? credentials.code === request.code && (!request.memberId || credentials.memberId === request.memberId)
        : credentials.sessionId !== null && request.sessionIds.includes(credentials.sessionId);
      if (!matches) continue;

      socket.emit('code' in request && !request.memberId ? 'room:ended' : 'room:kicked', {});
      void socket.leave(channel(credentials.code));
      changed.add(credentials.code);
      setTimeout(() => socket.disconnect(true), 250).unref();
    }
    for (const code of changed) this.broadcastParticipants(code);
    if ('code' in request && !request.memberId) this.cancelRecordingStop(request.code);
  };

  afterInit() {
    this.server.engine.use((request: IncomingMessage, _response: ServerResponse, next: (error?: Error) => void) => {
      next(this.settings.allowsOrigin(request.headers.origin) ? undefined : new Error('Заборонене джерело підключення.'));
    });
    this.server.use(async (socket, next) => {
      try {
        const credentials = this.access.verify(socket.handshake.auth.token);
        await this.access.authorize(credentials);
        socket.data.credentials = credentials;
        next();
      } catch (error) {
        if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
        const failure = new Error(errorMessage(error)) as Error & { data: { status: number } };
        failure.data = { status: error instanceof HttpException ? error.getStatus() : 500 };
        next(failure);
      }
    });
    this.events.on('chat', this.broadcastChat);
    this.events.on('revoked', this.revoke);
  }

  async handleConnection(socket: RoomSocket) {
    const credentials = socket.data.credentials!;
    try {
      await this.access.exclusive(credentials.code, async () => {
        const { room, member, isHost } = await this.access.authorize(credentials);
        const messages = await this.chat.history(room.id);
        if (!socket.connected) return;
        socket.data.participant = { id: member.id, name: member.displayName, isHost, mic: false, camera: false };
        await socket.join(channel(credentials.code));
        if (isHost) this.cancelRecordingStop(credentials.code);
        const participants = this.participants(credentials.code);
        if (room.recording && !participants.some(item => item.isHost)) this.scheduleRecordingStop(credentials.code);
        const expiresAt = Math.min(credentials.expiresAt, member.session?.expiresAt.getTime() ?? Infinity);
        socket.data.expiry = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now())).unref();
        socket.emit('room:state', {
          participants,
          messages,
          recording: room.recording,
          locked: room.locked,
        });
        this.broadcastParticipants(credentials.code);
      });
    } catch (error) {
      if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
      socket.disconnect(true);
    }
  }

  handleDisconnect(socket: RoomSocket) {
    clearTimeout(socket.data.expiry);
    const code = socket.data.credentials?.code;
    if (!code || !socket.data.participant) return;
    const participants = this.broadcastParticipants(code);
    if (socket.data.participant.isHost && !participants.some((item) => item.isHost)) {
      this.scheduleRecordingStop(code);
    }
  }

  onModuleDestroy() {
    this.events.off('chat', this.broadcastChat);
    this.events.off('revoked', this.revoke);
    for (const timer of this.recordingTimers.values()) clearTimeout(timer);
  }

  @SubscribeMessage('media:state')
  media(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, false, ({ room }) => {
      const value = object(input);
      if (typeof value.mic !== 'boolean' || typeof value.camera !== 'boolean') throw malformed();
      Object.assign(socket.data.participant!, { mic: value.mic, camera: value.camera });
      this.broadcastParticipants(room.code);
    });
  }

  @SubscribeMessage('chat:send')
  send(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, false, (actor) => {
      const text = object(input).text;
      if (typeof text !== 'string' || !text.trim() || [...text.trim()].length > 2000) {
        throw new BadRequestException('Повідомлення має містити від 1 до 2000 символів.');
      }
      return this.chat.send(actor, text.trim());
    });
  }

  @SubscribeMessage('moderation:mute')
  mute(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, true, async ({ room }) => {
      const params = object(input);
      if (params.source !== 'mic' && params.source !== 'camera') throw malformed();
      const id = targetId(params);
      await this.rooms.findTarget(room.id, id);
      await this.muteParticipant(room.code, id, params.source);
      this.broadcastParticipants(room.code);
    });
  }

  @SubscribeMessage('moderation:mute-all')
  muteAll(@ConnectedSocket() socket: RoomSocket) {
    return this.run(socket, true, async ({ room }) => {
      const hosts = await this.rooms.hostIdentities(room);
      const mediaParticipants = await this.livekit.otherParticipants(room.code, hosts);
      const ids = new Set(this.participants(room.code).filter(item => !item.isHost).map(({ id }) => id));
      for (const id of mediaParticipants) ids.add(id);
      const results = await Promise.allSettled([...ids].map(id => this.muteParticipant(room.code, id, 'mic')));
      this.broadcastParticipants(room.code);
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    });
  }

  @SubscribeMessage('moderation:request-unmute')
  requestUnmute(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, true, ({ room }) => {
      const targets = this.memberSockets(room.code, targetId(object(input)));
      if (!targets.length) throw targetMissing();
      for (const target of targets) target.emit('room:unmute-request', {});
    });
  }

  @SubscribeMessage('moderation:kick')
  kick(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, true, actor => this.rooms.kick(actor, targetId(object(input))));
  }

  @SubscribeMessage('moderation:end')
  end(@ConnectedSocket() socket: RoomSocket) {
    return this.run(socket, true, actor => this.rooms.end(actor));
  }

  @SubscribeMessage('moderation:recording')
  record(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, true, async actor => {
      const { recording } = object(input);
      if (typeof recording !== 'boolean') throw malformed();
      await this.rooms.setRecording(actor, recording);
      this.server.to(channel(actor.room.code)).emit('room:recording', { recording });
    });
  }

  @SubscribeMessage('moderation:lock')
  lock(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, true, async actor => {
      const { locked } = object(input);
      if (typeof locked !== 'boolean') throw malformed();
      await this.rooms.setLocked(actor, locked);
      this.server.to(channel(actor.room.code)).emit('room:locked', { locked });
    });
  }

  private async run(socket: RoomSocket, hostOnly: boolean, action: Action) {
    try {
      const credentials = socket.data.credentials;
      if (!credentials) throw new ForbiddenException('Підключіться до кімнати.');
      const rate = socket.data.rate;
      const now = Date.now();
      if (!rate || rate.until <= now) socket.data.rate = { until: now + 10000, count: 0 };
      const pending = socket.data.pending || 0;
      if (++socket.data.rate!.count > 40 || pending >= 8) throw new HttpException('', HttpStatus.TOO_MANY_REQUESTS);

      socket.data.pending = pending + 1;
      try {
        await this.access.exclusive(credentials.code, async () => {
          if (!socket.connected || !socket.rooms.has(channel(credentials.code))) {
            throw new ForbiddenException('Підключіться до кімнати.');
          }
          const actor = await this.access.authorize(credentials);
          if (hostOnly && !actor.isHost) throw new ForbiddenException('Ця дія доступна тільки організатору.');
          await action(actor);
        });
      } finally {
        socket.data.pending!--;
      }
      return { ok: true };
    } catch (error) {
      if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
      return { ok: false, message: errorMessage(error) };
    }
  }

  private async muteParticipant(code: string, id: string, source: MediaSource) {
    await this.livekit.mute(code, id, source);
    for (const socket of this.memberSockets(code, id)) {
      socket.data.participant![source] = false;
      socket.emit('room:muted', { source });
    }
    this.audit.write('room.muted');
  }

  private memberSockets(code: string, memberId: string) {
    return this.sockets(code).filter(socket => socket.data.participant?.id === memberId);
  }

  private sockets(code: string) {
    const ids = this.server.sockets.adapter.rooms.get(channel(code));
    return [...(ids || [])].map(id => this.server.sockets.sockets.get(id)).filter(s => s !== undefined);
  }

  private participants(code: string) {
    const unique = new Map<string, Participant>();
    for (const socket of this.sockets(code)) {
      const participant = socket.data.participant;
      if (!participant) continue;
      const existing = unique.get(participant.id);
      unique.set(participant.id, {
        ...participant, mic: participant.mic || !!existing?.mic, camera: participant.camera || !!existing?.camera,
      });
    }
    return [...unique.values()];
  }

  private broadcastParticipants(code: string) {
    const participants = this.participants(code);
    this.server.to(channel(code)).emit('room:participants', participants);
    return participants;
  }

  private cancelRecordingStop(code: string) {
    clearTimeout(this.recordingTimers.get(code));
    this.recordingTimers.delete(code);
  }

  private scheduleRecordingStop(code: string) {
    if (this.recordingTimers.has(code)) return;
    const timer = setTimeout(() => {
      this.recordingTimers.delete(code);
      void this.access.exclusive(code, async () => {
        if (this.participants(code).some(item => item.isHost)) return;
        if (await this.rooms.stopRecording(code)) {
          this.server.to(channel(code)).emit('room:recording', { recording: false });
        }
      }).catch(() => this.audit.write('signal.connection_failed'));
    }, 8000);
    this.recordingTimers.set(code, timer.unref());
  }
}

function channel(code: string) { return `conference:${code}`; }

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw malformed();
  return input as Record<string, unknown>;
}

function targetId(input: Record<string, unknown>) {
  if (typeof input.id !== 'string' || !uuidPattern.test(input.id)) throw malformed();
  return input.id;
}

function malformed() { return new BadRequestException('Некоректні дані події кімнати.'); }
function targetMissing() { return new NotFoundException('Учасника не знайдено.'); }
