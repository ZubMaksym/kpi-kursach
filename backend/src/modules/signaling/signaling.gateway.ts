import { HttpException, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer,
  type OnGatewayConnection, type OnGatewayDisconnect, type OnGatewayInit,
} from '@nestjs/websockets';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server, type Socket } from 'socket.io';

import { Audit } from '../../audit/audit.service';
import { apiError, errorDetails } from '../../common/errors/http-errors';
import { type Revocation, TransportEvents } from '../../common/events/transport-events';
import { uuidPattern } from '../../common/validation/identifiers';
import { Settings } from '../../config/settings';
import { AttendanceService } from '../rooms/attendance.service';
import { ChatService } from '../rooms/chat.service';
import { LiveKitService, type MediaSource } from '../rooms/livekit.service';
import { type AdmittedMember, endedRoom, participantState, requireHost, requireModerator, RoomAccess } from '../rooms/room-access';
import { RoomService } from '../rooms/room.service';

type Participant = ReturnType<typeof participantState>;
type ParticipantFlags = Pick<Participant, 'handRaised' | 'micLocked' | 'cameraLocked' | 'micRequested' | 'cameraRequested'>;
type SocketData = {
  credentials?: ReturnType<RoomAccess['verify']>;
  participant?: Participant;
  userId?: string | null;
  rate?: { until: number; count: number };
  pending?: number;
  expiry?: NodeJS.Timeout;
  revoked?: true;
};
type RoomSocket = Socket<any, any, any, SocketData>;
type Action = (actor: AdmittedMember) => unknown | Promise<unknown>;
type Permission = 'participant' | 'moderator' | 'owner';

@WebSocketGateway({ path: '/socket.io', maxHttpBufferSize: 16384, destroyUpgrade: false })
export class SignalingGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  private server!: Server<any, any, any, SocketData>;
  private readonly recordingSources = new Map<string, Set<string>>();

  constructor(
    private readonly settings: Settings,
    private readonly access: RoomAccess,
    private readonly rooms: RoomService,
    private readonly chat: ChatService,
    private readonly livekit: LiveKitService,
    private readonly audit: Audit,
    private readonly events: TransportEvents,
    private readonly attendance: AttendanceService,
  ) {}

  private readonly broadcastChat = (code: string, message: unknown) => {
    this.server.to(channel(code)).emit('chat:message', message);
  };

  private readonly revoke = (request: Revocation) => {
    const entireRoom = 'code' in request && !request.memberId;
    if (entireRoom) this.recordingSources.delete(request.code);

    const changed = new Set<string>();
    for (const socket of this.server.sockets.sockets.values()) {
      const credentials = socket.data.credentials;
      if (!credentials) continue;
      const matches = 'code' in request
        ? credentials.code === request.code && (!request.memberId || credentials.memberId === request.memberId)
        : credentials.sessionId !== null && request.sessionIds.includes(credentials.sessionId);
      if (!matches) continue;

      socket.data.revoked = true;
      socket.emit(entireRoom ? 'room:ended' : 'room:kicked', {});
      void socket.leave(channel(credentials.code));
      this.access.trackPresence(credentials.code, socket, false);
      this.attendance.leave(socket);
      this.updateRecording(credentials.code, socket.id, false);
      changed.add(credentials.code);
      setTimeout(() => socket.disconnect(true), 250).unref();
    }

    for (const code of changed) {
      this.broadcastParticipants(code);
      this.checkExpiration(code);
    }
  };

  afterInit() {
    this.server.engine.use((request: IncomingMessage, _response: ServerResponse, next: (error?: Error) => void) => {
      next(this.settings.allowsOrigin(request.headers.origin) ? undefined : new Error('The connection origin is forbidden.'));
    });

    this.server.use(async (socket, next) => {
      try {
        const credentials = this.access.verify(socket.handshake.auth.token);
        await this.access.authorize(credentials);
        socket.data.credentials = credentials;
        next();
      } catch (error) {
        if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
        const details = errorDetails(error);
        const failure = new Error(details.message) as Error & { data: { status: number; code: string } };
        failure.data = { status: error instanceof HttpException ? error.getStatus() : 500, code: details.code };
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
        const { room, member, isHost, isModerator } = await this.access.authorize(credentials);
        if (await this.rooms.expireEmpty(room)) throw endedRoom();

        const messages = await this.chat.history(room.id);
        if (!socket.connected || socket.data.revoked) return;

        socket.data.participant = participantState(room.code, member, isHost, isModerator);
        socket.data.userId = member.userId;
        await socket.join(channel(credentials.code));
        if (!this.isInRoom(socket, credentials.code)) return;

        this.access.trackPresence(credentials.code, socket, true);
        if (member.userId) this.attendance.join(socket, member.userId);

        const expiresAt = Math.min(credentials.expiresAt, member.session?.expiresAt.getTime() ?? Infinity);
        socket.data.expiry = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now())).unref();
        if (isHost && room.kind === 'interview' && !room.conductedAt) {
          await this.rooms.markInterviewConducted(room.id).catch(() => this.audit.write('room.interview_checkpoint_failed'));
        }
        if (!this.isInRoom(socket, credentials.code)) return;

        socket.emit('room:state', {
          participants: this.participants(credentials.code),
          messages,
          recording: this.recordingSources.has(credentials.code),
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
    if (!code) return;

    this.access.trackPresence(code, socket, false);
    this.attendance.leave(socket);
    this.updateRecording(code, socket.id, false);
    if (socket.data.participant) this.broadcastParticipants(code);
    this.checkExpiration(code);
  }

  onModuleDestroy() {
    this.events.off('chat', this.broadcastChat);
    this.events.off('revoked', this.revoke);
    this.recordingSources.clear();
  }

  @SubscribeMessage('media:state')
  media(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'participant', ({ room, member }) => {
      const value = object(input);
      if (typeof value.mic !== 'boolean' || typeof value.camera !== 'boolean') throw malformed();

      Object.assign(socket.data.participant!, {
        mic: value.mic && !member.micLocked, camera: value.camera && !member.cameraLocked,
      });
      this.broadcastParticipants(room.code);
      if ((value.mic && member.micLocked) || (value.camera && member.cameraLocked)) {
        throw apiError(403, 'MEDIA_LOCKED', 'The organizer locked this media source.');
      }
    });
  }

  @SubscribeMessage('chat:send')
  send(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'participant', (actor) => {
      const text = object(input).text;
      if (typeof text !== 'string' || !text.trim() || [...text.trim()].length > 2000) {
        throw apiError(400, 'INVALID_MESSAGE', 'Messages must contain between 1 and 2000 characters.');
      }
      return this.chat.send(actor, text.trim());
    });
  }

  @SubscribeMessage('hand:set')
  hand(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'participant', async ({ room, member }) => {
      const raised = object(input).raised;
      if (typeof raised !== 'boolean') throw malformed();

      const updated = await this.rooms.updateParticipant(room.id, member.id, { handRaised: raised });
      this.applyFlags(room.code, member.id, updated);
      this.broadcastParticipants(room.code);
    });
  }

  @SubscribeMessage('media:request-enable')
  requestEnable(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'participant', async ({ room, member }) => {
      const source = mediaSource(object(input));
      const [locked, requested] = mediaFields(source);
      if (!member[locked] || member[requested]) return;

      const updated = await this.rooms.updateParticipant(room.id, member.id, { [requested]: true });
      this.applyFlags(room.code, member.id, updated);
      this.broadcastParticipants(room.code);
    });
  }

  @SubscribeMessage('moderation:grant-media')
  grantMedia(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'moderator', async actor => {
      const { room } = actor;
      const value = object(input);
      const source = mediaSource(value);
      const id = targetId(value);
      if (typeof value.allow !== 'boolean') throw malformed();

      const target = await this.rooms.findModerationTarget(actor, id);
      const [, requested] = mediaFields(source);
      if (!target[requested] || !this.memberSockets(room.code, id).length) {
        throw apiError(409, 'MEDIA_REQUEST_NOT_FOUND', 'The participant has no pending request for this media source.');
      }
      if (value.allow) {
        await this.changeMediaLock(room, id, source, false);
      } else {
        const updated = await this.rooms.updateParticipant(room.id, id, { [requested]: false });
        this.applyFlags(room.code, id, updated);
        this.broadcastParticipants(room.code);
      }
    });
  }

  @SubscribeMessage('moderation:mute')
  mute(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'moderator', async actor => {
      const params = object(input);
      const source = mediaSource(params);
      const id = targetId(params);
      await this.rooms.findModerationTarget(actor, id);
      await this.changeMediaLock(actor.room, id, source, true);
    });
  }

  @SubscribeMessage('moderation:mute-all')
  muteAll(@ConnectedSocket() socket: RoomSocket) {
    return this.run(socket, 'moderator', async actor => {
      const { room } = actor;
      const mediaParticipants = await this.livekit.participantIdentities(room.code);
      const ids = new Set([...mediaParticipants, ...this.participants(room.code).map(({ id }) => id)]);
      const targets = await this.rooms.massMuteTargets(actor, [...ids]);
      const results = await Promise.allSettled(targets.map(({ id }) => this.changeMediaLock(room, id, 'mic', true)));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    });
  }

  @SubscribeMessage('moderation:request-unmute')
  requestUnmute(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'moderator', async actor => {
      const { room } = actor;
      const id = targetId(object(input));
      const target = await this.rooms.findModerationTarget(actor, id);
      const targets = this.memberSockets(room.code, id);
      if (!targets.length) throw targetMissing();
      if (target.micLocked) await this.changeMediaLock(room, id, 'mic', false);
      for (const target of targets) target.emit('room:unmute-request', {});
    });
  }

  @SubscribeMessage('moderation:kick')
  kick(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'moderator', actor => this.rooms.kick(actor, targetId(object(input))));
  }

  @SubscribeMessage('moderation:set-moderator')
  setModerator(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'owner', async actor => {
      const { targetId: id, enabled } = object(input);
      if (typeof id !== 'string' || !uuidPattern.test(id) || typeof enabled !== 'boolean') throw malformed();

      const { code } = actor.room;
      const userId = await this.rooms.setModerator(actor, id, enabled);
      for (const peer of this.sockets(code)) {
        if (peer.data.userId === userId && peer.data.participant) peer.data.participant.isModerator = enabled;
      }
      this.broadcastParticipants(code);
    });
  }

  @SubscribeMessage('moderation:end')
  end(@ConnectedSocket() socket: RoomSocket) {
    return this.run(socket, 'owner', actor => this.rooms.end(actor));
  }

  @SubscribeMessage('moderation:recording')
  record(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'owner', ({ room }) => {
      const { recording } = object(input);
      if (typeof recording !== 'boolean') throw malformed();
      this.updateRecording(room.code, socket.id, recording);
    });
  }

  @SubscribeMessage('moderation:lock')
  lock(@ConnectedSocket() socket: RoomSocket, @MessageBody() input: unknown) {
    return this.run(socket, 'owner', async actor => {
      const { locked } = object(input);
      if (typeof locked !== 'boolean') throw malformed();
      await this.rooms.setLocked(actor, locked);
      this.server.to(channel(actor.room.code)).emit('room:locked', { locked });
    });
  }

  private async run(socket: RoomSocket, permission: Permission, action: Action) {
    try {
      const credentials = socket.data.credentials;
      if (!credentials) throw notConnected();

      const rate = socket.data.rate;
      const now = Date.now();
      if (!rate || rate.until <= now) socket.data.rate = { until: now + 10000, count: 0 };
      const pending = socket.data.pending || 0;
      if (++socket.data.rate!.count > 40 || pending >= 8) throw new HttpException('', HttpStatus.TOO_MANY_REQUESTS);

      socket.data.pending = pending + 1;

      try {
        await this.access.exclusive(credentials.code, async () => {
          this.requireSocketInRoom(socket, credentials.code);
          const actor = await this.access.authorize(credentials);
          this.requireSocketInRoom(socket, credentials.code);
          if (permission === 'owner') requireHost(actor.room, actor.member.userId);
          if (permission === 'moderator') requireModerator(actor);
          await action(actor);
        });
      } finally {
        socket.data.pending!--;
      }

      return { ok: true };
    } catch (error) {
      if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
      return { ok: false, ...errorDetails(error) };
    }
  }

  private isInRoom(socket: RoomSocket, code: string) {
    return socket.connected && !socket.data.revoked && socket.rooms.has(channel(code));
  }

  private requireSocketInRoom(socket: RoomSocket, code: string) {
    if (!this.isInRoom(socket, code)) throw notConnected();
  }

  private async changeMediaLock(room: AdmittedMember['room'], id: string, source: MediaSource, value: boolean) {
    const [locked, requested] = mediaFields(source);
    const updated = await this.rooms.updateParticipant(room.id, id, { [locked]: value, [requested]: false });
    this.applyFlags(room.code, id, updated);
    this.events.emit('mediaPermissions', room.code, id, false);

    try {
      const live = await this.livekit.updateMediaPermissions(room.code, updated);
      if (!live) this.events.emit('mediaPermissions', room.code, id, true);
      if (value) await this.livekit.mute(room.code, id, source);
    } catch (error) {
      this.events.emit('mediaPermissions', room.code, id, true);
      await this.livekit.kick(room.code, id).catch(() => {});
      throw error;
    } finally {
      if (value) {
        for (const socket of this.memberSockets(room.code, id)) socket.emit('room:muted', { source });
        this.audit.write('room.muted');
      }
      this.broadcastParticipants(room.code);
    }
  }

  private applyFlags(code: string, id: string, flags: ParticipantFlags) {
    const { handRaised, micLocked, cameraLocked, micRequested, cameraRequested } = flags;
    for (const socket of this.memberSockets(code, id)) {
      const p = socket.data.participant!;
      Object.assign(p, {
        handRaised, micLocked, cameraLocked, micRequested, cameraRequested,
        mic: p.mic && !micLocked, camera: p.camera && !cameraLocked,
      });
    }
  }

  private checkExpiration(code: string) {
    if (!this.access.hasPresence(code)) void this.rooms.expireIfEmpty(code).catch(() => this.audit.write('room.cleanup_failed'));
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
    this.server.to(channel(code)).emit('room:participants', this.participants(code));
  }

  private updateRecording(code: string, socketId: string, recording: boolean) {
    // Update the source and publish its aggregate synchronously, including during revocation.
    const sources = this.recordingSources.get(code);
    if (recording) {
      if (sources) {
        sources.add(socketId);
        return;
      }
      this.recordingSources.set(code, new Set([socketId]));
    } else {
      if (!sources?.delete(socketId) || sources.size > 0) return;
      this.recordingSources.delete(code);
    }
    this.server.to(channel(code)).emit('room:recording', { recording });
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

function mediaSource(input: Record<string, unknown>): MediaSource {
  if (input.source !== 'mic' && input.source !== 'camera') throw malformed();
  return input.source;
}

function mediaFields(source: MediaSource) {
  return source === 'mic' ? ['micLocked', 'micRequested'] as const : ['cameraLocked', 'cameraRequested'] as const;
}

function malformed() { return apiError(400, 'VALIDATION_FAILED', 'The room event payload is invalid.'); }

function targetMissing() { return apiError(404, 'PARTICIPANT_NOT_FOUND', 'The participant was not found.'); }

function notConnected() { return apiError(403, 'SIGNAL_UNAVAILABLE', 'Connect to the room before sending an event.'); }
