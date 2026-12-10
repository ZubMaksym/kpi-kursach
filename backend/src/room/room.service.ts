import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';
import { passwordCost } from '../auth/auth.service';
import type { AccountSession } from '../auth/session.service';
import { Audit } from '../common/audit';
import { Mail } from '../common/mail';
import { prismaError, PrismaService } from '../common/prisma';
import { Settings } from '../common/settings';
import { TransportEvents } from '../common/transport-events';
import type { Room } from '../generated/prisma/client';
import { calendarInvitation } from './calendar-invitation';
import { CalendarService, type CalendarStatus } from './calendar.service';
import { LiveKitService } from './livekit.service';
import { type AdmittedMember, bannedMember, banKey, endedRoom, requireHost, RoomAccess } from './room-access';
import type { CreateRoomInput, InviteInput, JoinInput } from './room.dto';

@Injectable()
export class RoomService {
  constructor(
    private readonly db: PrismaService,
    private readonly settings: Settings,
    private readonly access: RoomAccess,
    private readonly livekit: LiveKitService,
    private readonly calendar: CalendarService,
    private readonly mail: Mail,
    private readonly audit: Audit,
    private readonly events: TransportEvents,
  ) {}

  async list(userId: string) {
    const rooms = await this.db.room.findMany({
      where: { ownerId: userId },
      orderBy: [{ createdAt: 'desc' }, { code: 'asc' }],
    });
    return rooms.map(room => this.describe(room, userId));
  }

  async get(code: string, userId?: string) {
    return this.describe(await this.access.locate(code), userId);
  }

  async create(userId: string, input: CreateRoomInput) {
    const scheduledAt = input.startsAt ? new Date(input.startsAt) : null;
    if (scheduledAt && (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now())) {
      throw new BadRequestException('Заплануйте зустріч на майбутній час.');
    }

    const password = input.generatePassword ? randomBytes(9).toString('base64url') : null;
    const passwordHash = password ? await bcrypt.hash(password, passwordCost) : null;
    const id = randomUUID();
    const code = randomBytes(8).toString('hex');
    const calendarDate = this.calendar.enabled ? scheduledAt : null;
    let calendarStatus: CalendarStatus = calendarDate ? 'failed' : 'disabled';
    const [stored, event] = await Promise.allSettled([
      this.db.room.create({
        data: { id, code, ownerId: userId, title: input.title, scheduledAt, allowGuests: input.allowGuests, passwordHash, calendarStatus },
      }),
      calendarDate
        ? this.calendar.insert({ id, title: input.title }, calendarDate, this.inviteUrl(code))
        : null,
    ]);
    if (stored.status === 'rejected') {
      // A timed-out insert might still have reached Google, so compensate by the known event ID.
      if (calendarDate && !await this.calendar.remove(id)) this.audit.write('room.calendar_compensation_failed');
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
          if (prismaError(error, 'P2025') && !await this.calendar.remove(id)) {
            this.audit.write('room.calendar_compensation_failed');
          }
        }
      } else {
        this.audit.write('room.calendar_failed');
      }
    }
    this.audit.write('room.created');
    return { ...this.describe(room, userId), password, calendarStatus };
  }

  async invite(code: string, userId: string, input: InviteInput) {
    const room = await this.access.locate(code);
    requireHost(room, userId);
    if (room.endedAt) throw endedRoom();
    let passwordLine = '';
    if (input.password !== undefined) {
      if (!room.passwordHash || !await matchesRoomPassword(room.passwordHash, input.password)) {
        throw new BadRequestException('Пароль не відповідає цій кімнаті.');
      }
      passwordLine = `\nПароль: ${input.password}`;
    }
    const date = room.scheduledAt ? `\nПочаток (UTC): ${room.scheduledAt.toISOString()}` : '';
    const { inviteUrl } = this.describe(room, userId);
    const text = `Зустріч: ${room.title}${date}\nПосилання: ${inviteUrl}${passwordLine}`;
    const subject = 'Запрошення на відеозустріч';
    try {
      if (room.scheduledAt) {
        const { googleUrl, attachment } = calendarInvitation(room, room.scheduledAt, inviteUrl);
        const instructions = 'Для інших календарів відкрийте вкладений файл videoconf.ics.';
        await this.mail.send(input.email, subject, `${text}\n\nДодати в Google Calendar: ${googleUrl}\n${instructions}`, {
          html: `<p>Зустріч: ${emailHtml(room.title)}<br>Початок (UTC): ${room.scheduledAt.toISOString()}${emailHtml(passwordLine).replace(/\n/g, '<br>')}</p>` +
            `<p><a href="${emailHtml(inviteUrl)}">Приєднатися до зустрічі</a></p>` +
            `<p><a href="${emailHtml(googleUrl)}">Додати в Google Calendar</a><br>${instructions}</p>`,
          attachments: [attachment],
        });
      } else {
        await this.mail.send(input.email, subject, text);
      }
    } catch (error) {
      this.audit.write('room.invite_failed');
      throw error;
    }
  }

  async join(code: string, account: AccountSession | null, guestId: string | null, input: JoinInput) {
    return this.access.exclusive(code, async () => {
      const room = await this.access.locate(code);
      const isHost = account?.user.id === room.ownerId;
      if (room.endedAt) throw endedRoom();
      if (!account && !room.allowGuests) throw new ForbiddenException('Організатор дозволив вхід лише зареєстрованим користувачам.');
      if (!isHost && room.locked) throw new ForbiddenException('Організатор заблокував вхід у кімнату.');
      if (!isHost && room.scheduledAt && room.scheduledAt > new Date()) {
        throw new ForbiddenException('Запланована зустріч ще не почалася.');
      }

      const principal = account ? `u:${account.user.id}:${account.id}` : `g:${guestId}`;
      if (await this.access.isBanned(room.id, banKey({ userId: account?.user.id ?? null, principal }))) throw bannedMember();
      if (!isHost && room.passwordHash && !await matchesRoomPassword(room.passwordHash, input.password)) {
        throw new ForbiddenException('Введіть правильний пароль кімнати.');
      }
      const displayName = account?.user.name ?? input.name;
      if (!displayName || (!account && !guestId)) throw new BadRequestException('Вкажіть ім’я для входу.');

      const member = await this.db.roomMember.upsert({
        where: { roomId_principal: { roomId: room.id, principal } },
        create: {
          roomId: room.id, principal, userId: account?.user.id,
          sessionId: account?.id, displayName,
        },
        update: { displayName },
      });
      return {
        room: this.describe(room, account?.user.id),
        participant: { id: member.id, name: member.displayName, isHost, mic: false, camera: false },
        roomToken: this.access.issue({ code, memberId: member.id, sessionId: member.sessionId }),
        livekitToken: await this.livekit.issue(code, member),
        livekitUrl: this.settings.livekitPublicUrl.toString().replace(/\/$/, ''),
      };
    });
  }

  async kick(actor: AdmittedMember, targetId: string) {
    requireHost(actor.room, actor.member.userId);
    const room = actor.room;
    const target = await this.findTarget(room.id, targetId);
    if (target.userId === room.ownerId) throw new ForbiddenException('Організатора не можна видалити з кімнати.');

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
    if (!member) throw new NotFoundException('Учасника не знайдено.');
    return member;
  }

  async hostIdentities(room: Room) {
    const hosts = await this.db.roomMember.findMany({
      where: { roomId: room.id, userId: room.ownerId }, select: { id: true },
    });
    return new Set(hosts.map(({ id }) => id));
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

  private describe(room: Room, userId?: string) {
    return {
      code: room.code,
      title: room.title,
      startsAt: room.scheduledAt?.toISOString() ?? null,
      endedAt: room.endedAt?.toISOString() ?? null,
      allowGuests: room.allowGuests,
      hasPassword: !!room.passwordHash,
      isHost: room.ownerId === userId,
      locked: room.locked,
      inviteUrl: this.inviteUrl(room.code),
    };
  }

  private inviteUrl(code: string) {
    return new URL(`/rooms/${code}`, this.settings.appUrl).toString();
  }
}

function emailHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function matchesRoomPassword(hash: string, candidate?: string) {
  if (!candidate || Buffer.byteLength(candidate, 'utf8') > 72 || candidate.includes('\0')) return false;
  return bcrypt.compare(candidate, hash);
}
