import { CanActivate, ConflictException, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type AccountRequest, type AccountSession, requireAccount, SessionService } from './session.service';

const expectedAccountCheck = Symbol('expectedAccountCheck');

export const CheckExpectedAccount = () => SetMetadata(expectedAccountCheck, true);

export function assertExpectedAccount(request: Request, account: AccountSession | null) {
  const expected = request.headers['x-expected-user-id'];
  if (expected !== undefined && expected !== (account?.user.id ?? 'guest')) {
    throw new ConflictException('Обліковий запис змінився. Оновіть сторінку та перевірте дані.');
  }
}

@Injectable()
export class AccountGuard implements CanActivate {
  constructor(private readonly sessions: SessionService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AccountRequest>();
    const account = await this.sessions.readAccount(request);
    if (this.reflector.get<boolean>(expectedAccountCheck, context.getHandler())) {
      assertExpectedAccount(request, account);
    }
    request.account = requireAccount(account);
    return true;
  }
}
