import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { apiError } from '../../common/errors/http-errors';
import { codePattern, uuidPattern } from '../../common/validation/identifiers';
import { PrismaService } from '../../database/prisma.service';
import type { Room } from '../../generated/prisma/client';
import { calendarEventEnd } from './calendar/calendar-invitation';

export type RoomCredentials = { code: string; memberId: string; sessionId: string | null };
type RoomClaims = { code?: string; sub?: string; sid?: string | null; exp?: number };
const issuer = 'conference-backend';

@Injectable()
export class RoomAccess {
  private readonly operations = new Map<string, Promise<void>>();
  private readonly presence = new Map<string, Set<object>>();

  constructor(private readonly db: PrismaService, private readonly jwt: JwtService) {}

  issue(credentials: RoomCredentials) {
    return this.jwt.sign({
      code: credentials.code, sub: credentials.memberId, sid: credentials.sessionId,
    }, { algorithm: 'HS256', issuer, audience: 'room', expiresIn: '12h' });
  }

  verify(token: unknown) {
    if (typeof token !== 'string' || token.length > 2048) throw invalidRoomToken();

    try {
      const claims = this.jwt.verify<RoomClaims>(token, { issuer, audience: 'room', algorithms: ['HS256'] });
      if (!claims.code || !codePattern.test(claims.code) || !claims.sub || !uuidPattern.test(claims.sub)
        || (claims.sid !== null && (typeof claims.sid !== 'string' || !uuidPattern.test(claims.sid)))
        || typeof claims.exp !== 'number') throw invalidRoomToken();
      return { code: claims.code, memberId: claims.sub, sessionId: claims.sid, expiresAt: claims.exp * 1000 };
    } catch {
      throw invalidRoomToken();
    }
  }

  async authorize(credentials: Pick<RoomCredentials, 'code' | 'memberId'> & { sessionId?: string | null; expiresAt?: number }) {
    if (credentials.expiresAt !== undefined && credentials.expiresAt <= Date.now()) throw invalidRoomToken();

    const member = await this.db.roomMember.findUnique({
      where: { id: credentials.memberId },
      include: { room: true, session: { select: { expiresAt: true } }, user: { select: { avatarVersion: true } } },
    });
    if (!member || member.room.code !== credentials.code
      || (credentials.sessionId !== undefined && member.sessionId !== credentials.sessionId)) {
      throw invalidRoomToken();
    }
    if (member.principal.startsWith('u:') && (!member.session || member.session.expiresAt <= new Date())) {
      throw invalidRoomToken();
    }
    if (member.room.endedAt) throw endedRoom();
    if (await this.isBanned(member.roomId, banKey(member))) throw bannedMember();

    const isHost = member.userId === member.room.ownerId;
    const isModerator = !isHost && await this.isModerator(member.roomId, member.userId);
    return { member, room: member.room, isHost, isModerator };
  }

  async isModerator(roomId: string, userId: string | null | undefined) {
    return !!userId && !!await this.db.roomModerator.findUnique({
      where: { roomId_userId: { roomId, userId } }, select: { userId: true },
    });
  }

  async locate(code: string) {
    if (!codePattern.test(code)) throw missingRoom();
    const room = await this.db.room.findUnique({ where: { code } });
    if (!room) throw missingRoom();
    return room;
  }

  isBanned(roomId: string, principal: string) {
    return this.db.roomBan.findUnique({ where: { roomId_principal: { roomId, principal } } });
  }

  trackPresence(code: string, connection: object, active: boolean) {
    if (active) {
      const connections = this.presence.get(code) ?? new Set<object>();
      connections.add(connection);
      this.presence.set(code, connections);
    } else {
      const connections = this.presence.get(code);
      connections?.delete(connection);
      if (connections?.size === 0) this.presence.delete(code);
    }
  }

  hasPresence(code: string) {
    return this.presence.has(code);
  }

  activeRoomCodes() {
    return [...this.presence.keys()];
  }

  async exclusive<T>(code: string, task: () => Promise<T>): Promise<T> {
    const previous = this.operations.get(code);
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.operations.set(code, current);

    try {
      await previous;
      return await task();
    } finally {
      release();
      if (this.operations.get(code) === current) this.operations.delete(code);
    }
  }
}

export type AdmittedMember = Awaited<ReturnType<RoomAccess['authorize']>>;

export function scheduledEnd(room: Pick<Room, 'scheduledAt' | 'endsAt'>) {
  return room.endsAt ?? (room.scheduledAt ? calendarEventEnd(room.scheduledAt) : null);
}

export function participantState(code: string, member: Pick<AdmittedMember['member'],
  'id' | 'userId' | 'displayName' | 'handRaised' | 'micLocked' | 'cameraLocked' | 'micRequested' | 'cameraRequested' | 'user'>,
  isHost: boolean, isModerator: boolean,
) {
  return {
    id: member.id,
    name: member.displayName,
    isHost,
    isModerator,
    isGuest: member.userId === null,
    avatarUrl: member.user?.avatarVersion
      ? `/api/rooms/${code}/participants/${member.id}/avatar?v=${member.user.avatarVersion}` : null,
    handRaised: member.handRaised,
    micLocked: member.micLocked,
    cameraLocked: member.cameraLocked,
    micRequested: member.micRequested,
    cameraRequested: member.cameraRequested,
    mic: false,
    camera: false,
  };
}

export function requireHost(room: Room, userId: string | null | undefined) {
  if (room.ownerId !== userId) throw apiError(403, 'HOST_REQUIRED', 'Only the organizer can perform this action.');
}

export function requireModerator(actor: AdmittedMember) {
  if (!actor.isHost && !actor.isModerator) {
    throw apiError(403, 'MODERATOR_REQUIRED', 'Only the organizer or a moderator can perform this action.');
  }
}

export function banKey(member: { userId: string | null; principal: string }) {
  return member.userId ? `u:${member.userId}` : member.principal;
}

export function missingRoom() { return apiError(404, 'ROOM_NOT_FOUND', 'The room was not found.'); }

export function endedRoom() { return apiError(410, 'ROOM_ENDED', 'The meeting has ended.'); }

export function bannedMember() { return apiError(403, 'ROOM_ACCESS_REVOKED', 'Access to this room was revoked.'); }

export function invalidRoomToken() { return apiError(401, 'INVALID_ROOM_TOKEN', 'A valid room token is required.'); }
