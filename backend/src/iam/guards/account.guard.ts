import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { expectedAccountCheck } from '../decorators/check-expected-account.decorator';
import { assertExpectedAccount } from '../expected-account';
import { type AccountRequest, requireAccount, SessionService } from '../session.service';

@Injectable()
export class AccountGuard implements CanActivate {
  constructor(private readonly sessions: SessionService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AccountRequest>();
    const account = await this.sessions.readIdentity(request);
    if (this.reflector.get<boolean>(expectedAccountCheck, context.getHandler())) {
      assertExpectedAccount(request, account);
    }
    request.account = requireAccount(account);

    return true;
  }
}
