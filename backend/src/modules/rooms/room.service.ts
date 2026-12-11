import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';

import { Audit } from '../../audit/audit.service';
import { apiError } from '../../common/errors/http-errors';
import { TransportEvents } from '../../common/events/transport-events';
import { uuidPattern } from '../../common/validation/identifiers';
import { Settings } from '../../config/settings';
import { prismaError, PrismaService } from '../../database/prisma.service';
import type { Room, RoomCleanup } from '../../generated/prisma/client';
import { passwordCost } from '../../iam/auth.service';
import type { AccountSession } from '../../iam/session.service';
import { Mail } from '../../integrations/mail/mail.service';
import { AttendanceService } from './attendance.service';
import { calendarEventEnd, calendarInvitation, defaultMeetingDurationMs } from './calendar/calendar-invitation';
import { CalendarService, type CalendarStatus } from './calendar/calendar.service';
import type { CreateRoomInput } from './dto/create-room.dto';
import type { InviteInput } from './dto/invite.dto';
import type { JoinInput } from './dto/join.dto';
import { LiveKitService } from './livekit.service';
import {
  type AdmittedMember, bannedMember, banKey, endedRoom, invalidRoomToken, participantState, requireHost,
  requireModerator, RoomAccess, scheduledEnd,
} from './room-access';

@Injectable()
export class RoomService implements OnModuleInit, OnModuleDestroy {
  private lifecycleTimer?: NodeJS.Timeout;
  private lifecycleRun?: Promise<void>;

  constructor(
    private readonly db: PrismaService,
    private readonly settings: Settings,
    private readonly access: RoomAccess,
    private readonly livekit: LiveKitService,
    private readonly calendar: CalendarService,
    private readonly mail: Mail,
    private readonly audit: Audit,
    private readonly events: TransportEvents,
    private readonly attendance: AttendanceService,
  ) {}

  onModuleInit() {
    this.scanLifecycle();
    this.lifecycleTimer = setInterval(() => this.scanLifecycle(), 5000).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.lifecycleTimer);
    await this.lifecycleRun;
  }

  async list(userId: string) {
    const account = await this.db.user.findUnique({
      where: { id: userId }, select: { email: true, emailVerifiedAt: true },
    });
    const email = account?.emailVerifiedAt ? account.email.trim().toLowerCase() : null;

    const rooms = await this.db.room.findMany({
      where: {
        OR: [
          { ownerId: userId },
          { moderators: { some: { userId } } },
          ...(email ? [{ invitations: { some: { email } } }] : []),
        ],
      },
      include: { moderators: { where: { userId }, select: { userId: true } } },
      orderBy: [{ createdAt: 'desc' }, { code: 'asc' }],
    });

    return rooms.map(room => this.describe(room, userId, room.moderators.length > 0));
  }

  async stats(userId: string) {
    const [attendedSeconds, hostedInterviews] = await Promise.all([
      this.attendance.attendedSeconds(userId),
      this.db.room.count({
        where: { ownerId: userId, kind: 'interview', endedAt: { not: null }, conductedAt: { not: null } },
      }),
    ]);

    return { attendedSeconds, hostedInterviews };
  }

  async get(code: string, userId?: string) {
    const room = await this.access.locate(code);
    return this.describe(room, userId, await this.access.isModerator(room.id, userId));
  }

  async create(userId: string, input: CreateRoomInput) {
    const scheduledAt = input.startsAt ? new Date(input.startsAt) : null;
    if (scheduledAt && (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now())) {
      throw apiError(400, 'INVALID_START_TIME', 'Schedule the meeting for a future time.');
    }

    const endsAt = input.endsAt ? new Date(input.endsAt) : scheduledAt && calendarEventEnd(scheduledAt);
    if (endsAt && (!scheduledAt || !Number.isFinite(endsAt.getTime()) || endsAt <= scheduledAt)) {
      throw apiError(400, 'INVALID_END_TIME', 'The scheduled end must be after the scheduled start.');
    }

    const password = input.generatePassword ? randomBytes(9).toString('base64url') : null;
    const passwordHash = password ? await bcrypt.hash(password, passwordCost) : null;
    const id = randomUUID();
    const code = randomBytes(8).toString('hex');

    return this.access.exclusive(code, async () => {
      const target = scheduledAt ? await this.calendar.targetFor(userId) : undefined;
      const calendarDate = target ? scheduledAt : null;
      let calendarStatus: CalendarStatus = calendarDate ? 'failed' : 'disabled';

      const [stored, event] = await Promise.allSettled([
        this.db.room.create({
          data: {
            id, code, ownerId: userId, title: input.title, kind: input.kind, scheduledAt, endsAt, allowGuests: input.allowGuests, passwordHash,
            calendarStatus, calendarId: target?.calendarId, calendarPersonal: target?.calendarPersonal,
          },
        }),
        calendarDate
          ? this.calendar.insert({ id, title: input.title }, calendarDate, this.inviteUrl(code), endsAt ?? undefined, target)
          : null,
      ]);

      if (stored.status === 'rejected') {
        // A timed-out insert might still have reached Google, so compensate by the known event ID.
        if (calendarDate && !await this.calendar.remove(id, target)) this.audit.write('room.calendar_compensation_failed');
        throw stored.reason;
      }

      const room = stored.value;
      if (calendarDate) {
        if (event.status === 'fulfilled' && event.value) {
          try {
            await this.db.room.update({
              where: { id }, data: { calendarStatus: 'synced', calendarEventId: event.value },
            });
            calendarStatus = 'synced';
          } catch (error) {
            this.audit.write('room.calendar_failed');
            if (prismaError(error, 'P2025') && !await this.calendar.remove(id, target)) {
              this.audit.write('room.calendar_compensation_failed');
            }
          }
        } else {
          this.audit.write('room.calendar_failed');
        }
      }

      this.audit.write('room.created');

      return { ...this.describe(room, userId), password, calendarStatus };
    });
  }

  async invite(code: string, userId: string, input: InviteInput) {
    const room = await this.access.locate(code);
    requireHost(room, userId);
    if (room.endedAt) throw endedRoom();

    let passwordLine = '';
    if (input.password !== undefined) {
      if (!room.passwordHash || !await matchesRoomPassword(room.passwordHash, input.password)) {
        throw apiError(400, 'INVALID_INVITE_PASSWORD', 'The password does not match the room.');
      }
      passwordLine = `\nПароль: ${input.password}`;
    }

    const end = scheduledEnd(room);
    const date = room.scheduledAt && end
      ? `\nПочаток (UTC): ${room.scheduledAt.toISOString()}\nКінець (UTC): ${end.toISOString()}` : '';
    const { inviteUrl } = this.describe(room, userId);
    const text = `Зустріч: ${room.title}${date}\nПосилання: ${inviteUrl}${passwordLine}`;
    const subject = 'Запрошення на відеозустріч';
    const email = input.email.trim().toLowerCase();

    try {
      if (room.scheduledAt && end) {
        const { googleUrl, attachment } = calendarInvitation(room, room.scheduledAt, inviteUrl, end);
        const instructions = 'Для інших календарів відкрийте вкладений файл videoconf.ics.';
        await this.mail.send(email, subject, `${text}\n\nДодати в Google Calendar: ${googleUrl}\n${instructions}`, {
          html: `<p>Зустріч: ${emailHtml(room.title)}${emailHtml(date + passwordLine).replace(/\n/g, '<br>')}</p>` +
            `<p><a href="${emailHtml(inviteUrl)}">Приєднатися до зустрічі</a></p>` +
            `<p><a href="${emailHtml(googleUrl)}">Додати в Google Calendar</a><br>${instructions}</p>`,
          attachments: [attachment],
        });
      } else {
        await this.mail.send(email, subject, text);
      }

      const sentAt = new Date();
      await this.db.roomInvitation.upsert({
        where: { roomId_email: { roomId: room.id, email } },
        create: { roomId: room.id, email, sentAt },
        update: { sentAt },
      });
    } catch (error) {
      this.audit.write('room.invite_failed');
      if (prismaError(error, 'P2003')) throw endedRoom();
      throw error;
    }
  }

  async join(code: string, account: AccountSession | null, guestId: string | null, input: JoinInput) {
    return this.access.exclusive(code, async () => {
      const room = await this.access.locate(code);
      const isHost = account?.user.id === room.ownerId;
      if (room.endedAt || await this.expireEmpty(room)) throw endedRoom();
      if (!account && !room.allowGuests) throw apiError(403, 'GUESTS_DISABLED', 'This meeting is restricted to registered users.');
      if (!isHost && room.locked) throw apiError(403, 'ROOM_LOCKED', 'The organizer locked entry to the room.');
      if (!isHost && room.scheduledAt && room.scheduledAt > new Date()) {
        throw apiError(403, 'ROOM_NOT_STARTED', 'The scheduled meeting has not started.');
      }

      const principal = memberPrincipal(account, guestId);
      if (await this.access.isBanned(room.id, banKey({ userId: account?.user.id ?? null, principal }))) throw bannedMember();
      if (!isHost && room.passwordHash && !await matchesRoomPassword(room.passwordHash, input.password)) {
        throw apiError(403, 'INVALID_ROOM_PASSWORD', 'The room password is incorrect.');
      }

      const displayName = account?.user.name ?? input.name;
      if (!displayName || (!account && !guestId)) throw apiError(400, 'GUEST_NAME_REQUIRED', 'Enter a name to join the room.');

      const member = await this.db.roomMember.upsert({
        where: { roomId_principal: { roomId: room.id, principal } },
        create: {
          roomId: room.id, principal, userId: account?.user.id,
          sessionId: account?.id, displayName,
        },
        update: { displayName },
        include: { user: { select: { avatarVersion: true } } },
      });

      const isModerator = !isHost && await this.access.isModerator(room.id, member.userId);
      return {
        room: this.describe(room, account?.user.id, isModerator),
        participant: participantState(code, member, isHost, isModerator),
        roomToken: this.access.issue({ code, memberId: member.id, sessionId: member.sessionId }),
        livekitToken: await this.livekit.issue(code, member),
        livekitUrl: this.settings.livekitPublicUrl.toString().replace(/\/$/, ''),
      };
    });
  }

  async participantAvatar(code: string, targetId: string, account: AccountSession | null, guestId: string | null) {
    if (!account && !guestId) throw invalidRoomToken();
    if (!uuidPattern.test(targetId)) throw apiError(404, 'AVATAR_NOT_FOUND', 'The avatar was not found.');

    const room = await this.access.locate(code);
    const viewer = await this.db.roomMember.findUnique({
      where: { roomId_principal: { roomId: room.id, principal: memberPrincipal(account, guestId) } },
      select: { id: true },
    });
    if (!viewer) throw invalidRoomToken();

    await this.access.authorize({ code, memberId: viewer.id, sessionId: account?.id ?? null });

    const target = await this.db.roomMember.findFirst({
      where: { id: targetId, roomId: room.id },
      select: { user: { select: { avatar: true } } },
    });
    if (!target?.user?.avatar) throw apiError(404, 'AVATAR_NOT_FOUND', 'The avatar was not found.');
    return target.user.avatar;
  }

  async deleteRoom(code: string, userId: string) {
    return this.access.exclusive(code, async () => {
      const room = await this.access.locate(code);
      requireHost(room, userId);

      const cleanup = await this.db.$transaction(async transaction => {
        await transaction.room.delete({ where: { id: room.id } });
        const calendarPending = room.calendarStatus !== 'disabled' || !!room.calendarEventId;
        return transaction.roomCleanup.upsert({
          where: { code },
          create: {
            code, roomId: room.id, calendarPending, mediaPending: true,
            calendarId: room.calendarId, calendarPersonal: room.calendarPersonal, calendarOwnerId: userId,
          },
          update: {
            calendarPending, mediaPending: true, retryAt: new Date(),
            calendarId: room.calendarId, calendarPersonal: room.calendarPersonal, calendarOwnerId: userId,
          },
        });
      });

      this.events.emit('revoked', { code });
      this.audit.write('room.deleted');
      await this.cleanRoom(cleanup).catch(() => this.audit.write('room.cleanup_failed'));
    });
  }

  async expireIfEmpty(code: string) {
    await this.access.exclusive(code, async () => {
      const room = await this.db.room.findUnique({ where: { code } });
      if (room) await this.expireEmpty(room);
    });
  }

  // Call while holding the room's exclusive queue, before admitting a new connection.
  async expireEmpty(room: Room) {
    const deadline = scheduledEnd(room);
    if (room.endedAt || !deadline || deadline.getTime() > Date.now() || this.access.hasPresence(room.code)) return false;
    if (await this.livekit.hasParticipants(room.code)) return false;

    await this.db.$transaction(async transaction => {
      await transaction.room.updateMany({ where: { id: room.id, endedAt: null }, data: { endedAt: new Date() } });
      await transaction.roomCleanup.upsert({
        where: { code: room.code },
        create: { code: room.code, roomId: room.id, calendarPending: false, mediaPending: true },
        update: {},
      });
    });
    this.events.emit('revoked', { code: room.code });

    this.audit.write('room.ended');

    return true;
  }

  private scanLifecycle() {
    this.lifecycleRun ??= this.sweepLifecycle()
      .catch(() => this.audit.write('room.cleanup_failed'))
      .finally(() => { this.lifecycleRun = undefined; });
  }

  private async sweepLifecycle() {
    const now = new Date();
    const expired = await this.db.room.findMany({
      where: {
        endedAt: null,
        code: { notIn: this.access.activeRoomCodes() },
        OR: [
          { endsAt: { lte: now } },
          { endsAt: null, scheduledAt: { lte: new Date(now.getTime() - defaultMeetingDurationMs) } },
        ],
      },
      select: { code: true },
      orderBy: { createdAt: 'asc' },
      take: 25,
    });
    const pending = await this.db.roomCleanup.findMany({
      where: { retryAt: { lte: now } }, orderBy: { retryAt: 'asc' }, take: 25,
    });
    const results = await Promise.allSettled([
      ...expired.map(({ code }) => this.expireIfEmpty(code)),
      ...pending.map(({ code }) => this.access.exclusive(code, async () => {
        const cleanup = await this.db.roomCleanup.findUnique({ where: { code } });
        if (cleanup) await this.cleanRoom(cleanup);
      })),
    ]);
    if (results.some(result => result.status === 'rejected')) this.audit.write('room.cleanup_failed');
  }

  private async cleanRoom(cleanup: RoomCleanup) {
    const { code, roomId } = cleanup;
    const [media, calendar] = await Promise.allSettled([
      cleanup.mediaPending ? this.livekit.end(code) : undefined,
      cleanup.calendarPending ? this.calendar.removeStored(roomId, cleanup.calendarOwnerId, cleanup, this.inviteUrl(code)) : true,
    ]);
    const mediaPending = media.status === 'rejected';
    const calendarPending = calendar.status !== 'fulfilled' || !calendar.value;
    if (!mediaPending && !calendarPending) {
      await this.db.roomCleanup.deleteMany({ where: { code } });
      return;
    }

    this.audit.write('room.cleanup_failed');
    await this.db.roomCleanup.update({
      where: { code }, data: { mediaPending, calendarPending, retryAt: new Date(Date.now() + 30000) },
    });
  }

  async kick(actor: AdmittedMember, targetId: string) {
    const room = actor.room;
    const target = await this.findModerationTarget(actor, targetId);
    if (target.userId === room.ownerId) throw apiError(403, 'CANNOT_REMOVE_HOST', 'The organizer cannot be removed from the room.');
    if (actor.isHost && await this.access.isModerator(room.id, target.userId)) {
      throw apiError(403, 'PROTECTED_PARTICIPANT', 'Revoke the moderator role before removing this participant.');
    }

    const targets = target.userId ? await this.db.roomMember.findMany({
      where: { userId: target.userId, roomId: room.id }, select: { id: true },
    }) : [target];
    const principal = banKey(target);
    await this.db.roomBan.upsert({
      where: { roomId_principal: { roomId: room.id, principal } },
      create: { roomId: room.id, principal }, update: {},
    });
    for (const { id } of targets) this.events.emit('revoked', { code: room.code, memberId: id });
    this.audit.write('room.kicked');
    await Promise.all(targets.map(({ id }) => this.livekit.kick(room.code, id)));
  }

  async findTarget(roomId: string, id: string) {
    const member = await this.db.roomMember.findFirst({ where: { id, roomId } });
    if (!member) throw apiError(404, 'PARTICIPANT_NOT_FOUND', 'The participant was not found.');
    return member;
  }

  async findModerationTarget(actor: AdmittedMember, id: string) {
    requireModerator(actor);
    const target = await this.findTarget(actor.room.id, id);
    if (!actor.isHost && (target.userId === actor.room.ownerId
      || await this.access.isModerator(actor.room.id, target.userId))) {
      throw apiError(403, 'PROTECTED_PARTICIPANT', 'A moderator cannot take action against the organizer or another moderator.');
    }
    return target;
  }

  async setModerator(actor: AdmittedMember, id: string, enabled: boolean) {
    requireHost(actor.room, actor.member.userId);
    const roomId = actor.room.id;
    const target = await this.findTarget(roomId, id);
    const { userId } = target;
    if (!userId || userId === actor.room.ownerId) {
      throw apiError(403, 'INVALID_MODERATOR_TARGET', 'Only a registered participant can be appointed as a moderator.');
    }
    if (enabled) {
      if (await this.access.isBanned(roomId, banKey(target))) throw bannedMember();

      await this.db.roomModerator.upsert({
        where: { roomId_userId: { roomId, userId } },
        create: { roomId, userId },
        update: {},
      });
      this.audit.write('room.moderator_granted');
    } else {
      await this.db.roomModerator.deleteMany({ where: { roomId, userId } });
      this.audit.write('room.moderator_removed');
    }

    return userId;
  }

  async markInterviewConducted(roomId: string) {
    await this.db.room.updateMany({
      where: { id: roomId, kind: 'interview', conductedAt: null, endedAt: null },
      data: { conductedAt: new Date() },
    });
  }

  async updateParticipant(roomId: string, id: string, data: Partial<{
    handRaised: boolean; micLocked: boolean; cameraLocked: boolean; micRequested: boolean; cameraRequested: boolean;
  }>) {
    try {
      return await this.db.roomMember.update({ where: { id, roomId }, data });
    } catch (error) {
      if (prismaError(error, 'P2025')) throw apiError(404, 'PARTICIPANT_NOT_FOUND', 'The participant was not found.');
      throw error;
    }
  }

  async massMuteTargets(actor: AdmittedMember, ids: string[]) {
    requireModerator(actor);
    const { room } = actor;
    const protectedUsers = [room.ownerId];
    if (!actor.isHost) {
      const moderators = await this.db.roomModerator.findMany({ where: { roomId: room.id }, select: { userId: true } });
      protectedUsers.push(...moderators.map(({ userId }) => userId));
    }

    return this.db.roomMember.findMany({
      where: {
        roomId: room.id,
        id: { in: ids.filter(id => uuidPattern.test(id)) },
        OR: [{ userId: null }, { userId: { notIn: protectedUsers } }],
      },
      select: { id: true },
    });
  }

  async end(actor: AdmittedMember) {
    requireHost(actor.room, actor.member.userId);
    const { id, code } = actor.room;
    await this.db.room.update({ where: { id }, data: { endedAt: new Date() } });

    this.events.emit('revoked', { code });

    this.audit.write('room.ended');
    await this.livekit.end(code);
  }

  async setLocked(actor: AdmittedMember, locked: boolean) {
    requireHost(actor.room, actor.member.userId);
    await this.db.room.update({ where: { id: actor.room.id }, data: { locked } });
  }

  private describe(room: Room, userId?: string, isModerator = false) {
    return {
      code: room.code,
      title: room.title,
      kind: room.kind,
      startsAt: room.scheduledAt?.toISOString() ?? null,
      endsAt: scheduledEnd(room)?.toISOString() ?? null,
      endedAt: room.endedAt?.toISOString() ?? null,
      allowGuests: room.allowGuests,
      hasPassword: !!room.passwordHash,
      isHost: room.ownerId === userId,
      isModerator: room.ownerId !== userId && isModerator,
      locked: room.locked,
      inviteUrl: this.inviteUrl(room.code),
    };
  }

  private inviteUrl(code: string) {
    return new URL(`/rooms/${code}`, this.settings.appUrl).toString();
  }
}

function memberPrincipal(account: AccountSession | null, guestId: string | null) {
  return account ? `u:${account.user.id}:${account.id}` : `g:${guestId}`;
}

function emailHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function matchesRoomPassword(hash: string, candidate?: string) {
  if (!candidate || Buffer.byteLength(candidate, 'utf8') > 72 || candidate.includes('\0')) return false;
  return bcrypt.compare(candidate, hash);
}
