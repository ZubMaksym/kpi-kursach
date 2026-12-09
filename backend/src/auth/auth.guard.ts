import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { type AccountRequest, requireAccount, SessionService } from './session.service';

@Injectable()
export class AccountGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AccountRequest>();
    request.account = requireAccount(await this.sessions.readAccount(request));
    return true;
  }
}
