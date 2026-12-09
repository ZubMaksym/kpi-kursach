import {
  ForbiddenException, GoneException, Injectable, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { codePattern, uuidPattern } from '../common/input';
import { PrismaService } from '../common/prisma';
import type { Room } from '../generated/prisma/client';

export type RoomCredentials = { code: string; memberId: string; sessionId: string | null };
type RoomClaims = { code?: string; sub?: string; sid?: string | null; exp?: number };
const issuer = 'conference-backend';

@Injectable()
export class RoomAccess {
  private readonly operations = new Map<string, Promise<void>>();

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
      include: { room: true, session: { select: { expiresAt: true } } },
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
    return { member, room: member.room, isHost: member.userId === member.room.ownerId };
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

export function requireHost(room: Room, userId: string | null | undefined) {
  if (room.ownerId !== userId) throw new ForbiddenException('Ця дія доступна тільки організатору.');
}

export function banKey(member: { userId: string | null; principal: string }) {
  return member.userId ? `u:${member.userId}` : member.principal;
}

export function missingRoom() { return new NotFoundException('Кімнату не знайдено.'); }
export function endedRoom() { return new GoneException('Зустріч завершилася.'); }
export function bannedMember() { return new ForbiddenException('Доступ до цієї кімнати відкликано.'); }
export function invalidRoomToken() { return new UnauthorizedException('Потрібен дійсний токен кімнати.'); }
