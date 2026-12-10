import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get,
  NotFoundException, Patch, Post, Req, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { DeleteProfileInput } from '../auth/auth.dto';
import { AccountGuard, CheckExpectedAccount } from '../auth/auth.guard';
import { type AccountRequest, publicUser, SessionService } from '../auth/session.service';
import { Audit } from '../common/audit';
import { ProfileNameInput } from '../common/input';
import { prismaError, PrismaService } from '../common/prisma';
import { TransportEvents } from '../common/transport-events';

const avatarLimit = 2 * 1024 * 1024;
const avatarSelect = { id: true, name: true, email: true, avatarVersion: true };

@Controller('users/me')
@UseGuards(AccountGuard)
export class UserController {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionService,
    private readonly events: TransportEvents,
    private readonly audit: Audit,
  ) {}

  @Get()
  me(@Req() request: AccountRequest) {
    return publicUser(request.account.user);
  }

  @Patch()
  @CheckExpectedAccount()
  async update(@Req() request: AccountRequest, @Body() input: ProfileNameInput) {
    const user = await this.db.user.update({
      where: { id: request.account.user.id }, data: { name: input.name }, select: avatarSelect,
    });
    return publicUser(user);
  }

  @Get('avatar')
  async avatar(@Req() request: AccountRequest) {
    const user = await this.db.user.findUnique({
      where: { id: request.account.user.id }, select: { avatar: true },
    });
    if (!user?.avatar) throw new NotFoundException('Аватар не знайдено.');
    return new StreamableFile(Buffer.from(user.avatar), { type: 'image/webp', length: user.avatar.length });
  }

  @Post('avatar')
  @CheckExpectedAccount()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: avatarLimit, files: 1, fields: 0 } }))
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async upload(@Req() request: AccountRequest, @UploadedFile() file?: Express.Multer.File) {
    if (!file?.size) throw new BadRequestException('Виберіть файл аватара.');
    const avatar = await normalizeAvatar(file.buffer);
    const user = await this.db.user.update({
      where: { id: request.account.user.id },
      data: { avatar, avatarVersion: randomUUID() },
      select: avatarSelect,
    });
    return publicUser(user);
  }

  @Delete()
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 6, ttl: 60000 } })
  async remove(
    @Req() request: AccountRequest, @Body() input: DeleteProfileInput, @Res({ passthrough: true }) response: Response,
  ) {
    const id = request.account.user.id;
    const user = await this.db.user.findUnique({ where: { id }, select: { passwordHash: true } });
    if (!user || Buffer.byteLength(input.password, 'utf8') > 72 || input.password.includes('\0')
      || !await bcrypt.compare(input.password, user.passwordHash)) {
      throw new ForbiddenException('Пароль неправильний.');
    }
    try {
      const deleted = await this.db.user.delete({
        where: { id, passwordHash: user.passwordHash },
        select: { rooms: { select: { code: true } }, sessions: { select: { id: true } } },
      });
      for (const { code } of deleted.rooms) this.events.emit('revoked', { code });
      this.events.emit('revoked', { sessionIds: deleted.sessions.map(({ id }) => id) });
    } catch (error) {
      if (prismaError(error, 'P2025')) throw new ForbiddenException('Пароль неправильний.');
      throw error;
    }
    this.sessions.clearAccount(response);
    this.audit.write('user.deleted');
    return { ok: true };
  }
}

export async function normalizeAvatar(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'error' });
    const metadata = await image.metadata();
    if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format)) throw new Error();
    return await image.rotate().resize(512, 512, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  } catch {
    throw new BadRequestException('Аватар має бути справжнім зображенням PNG, JPEG або WebP до 4096 × 4096 пікселів.');
  }
}
