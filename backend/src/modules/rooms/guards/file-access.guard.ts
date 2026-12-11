import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { apiError } from '../../../common/errors/http-errors';
import { RoomAccess } from '../room-access';

export type RoomRequest = Request & { credentials: ReturnType<RoomAccess['verify']> };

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
