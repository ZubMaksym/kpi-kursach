import { apiError } from '../common/http-errors';
import {
  Body, CanActivate, Controller, Delete, ExecutionContext, Get, Injectable, Param,
  Post, Req, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AccountGuard, assertExpectedAccount, CheckExpectedAccount } from '../auth/auth.guard';
import { type AccountRequest, SessionService } from '../auth/session.service';
import { ChatService } from './chat.service';
import { RoomAccess } from './room-access';
import { CreateRoomInput, InviteInput, JoinInput } from './room.dto';
import { RoomService } from './room.service';

type RoomRequest = Request & { credentials: ReturnType<RoomAccess['verify']> };

@Injectable()
export class FileAccessGuard implements CanActivate {
  constructor(private readonly access: RoomAccess) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<RoomRequest>();
    const token = /^Bearer ([\w.-]+)$/i.exec(request.headers.authorization || '')?.[1];
    request.credentials = this.access.verify(token);
    if (request.credentials.code !== request.params.code) {
      throw apiError(403, 'WRONG_ROOM_TOKEN', 'The token belongs to another room.');
    }
    await this.access.authorize(request.credentials);
    return true;
  }
}

@Controller('rooms')
export class RoomController {
  constructor(
    private readonly rooms: RoomService,
    private readonly sessions: SessionService,
    private readonly access: RoomAccess,
    private readonly chat: ChatService,
  ) {}

  @Get()
  @UseGuards(AccountGuard)
  list(@Req() request: AccountRequest) {
    return this.rooms.list(request.account.user.id);
  }

  @Get('stats')
  @UseGuards(AccountGuard)
  stats(@Req() request: AccountRequest) {
    return this.rooms.stats(request.account.user.id);
  }

  @Get(':code')
  async get(@Param('code') code: string, @Req() request: Request) {
    const account = await this.sessions.readAccount(request);
    return this.rooms.get(code, account?.user.id);
  }

  @Post()
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  create(@Req() request: AccountRequest, @Body() input: CreateRoomInput) {
    return this.rooms.create(request.account.user.id, input);
  }

  @Delete(':code')
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async deleteRoom(@Param('code') code: string, @Req() request: AccountRequest) {
    await this.rooms.deleteRoom(code, request.account.user.id);
    return { ok: true };
  }

  @Post(':code/invite')
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async invite(@Param('code') code: string, @Req() request: AccountRequest, @Body() input: InviteInput) {
    await this.rooms.invite(code, request.account.user.id, input);
    return { ok: true };
  }

  @Post(':code/join')
  @Throttle({ default: { limit: 45, ttl: 60000 } })
  async join(
    @Param('code') code: string, @Req() request: Request,
    @Body() input: JoinInput, @Res({ passthrough: true }) response: Response,
  ) {
    const account = await this.sessions.readAccount(request);
    assertExpectedAccount(request, account);
    return this.rooms.join(code, account, account ? null : this.sessions.guestId(request, response), input);
  }

  @Get(':code/participants/:id/avatar')
  async avatar(@Param('code') code: string, @Param('id') id: string, @Req() request: Request) {
    const account = await this.sessions.readAccount(request);
    const avatar = await this.rooms.participantAvatar(code, id, account, account ? null : this.sessions.readGuestId(request));
    return new StreamableFile(Buffer.from(avatar), { type: 'image/webp', length: avatar.length });
  }

  @Post(':code/files')
  @UseGuards(FileAccessGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 } }))
  upload(@Req() request: RoomRequest, @UploadedFile() file?: Express.Multer.File) {
    return this.access.exclusive(request.credentials.code, async () => {
      return this.chat.upload(await this.access.authorize(request.credentials), file);
    });
  }

  @Get(':code/files/:id')
  @UseGuards(FileAccessGuard)
  async download(@Req() request: RoomRequest, @Param('id') id: string) {
    const actor = await this.access.authorize(request.credentials);
    const { data, disposition } = await this.chat.download(actor.room.id, id);
    return new StreamableFile(data, { type: 'application/octet-stream', length: data.length, disposition });
  }
}
