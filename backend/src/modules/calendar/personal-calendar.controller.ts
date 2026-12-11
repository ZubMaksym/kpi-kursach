import { Controller, Delete, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { Settings } from '../../config/settings';
import { CheckExpectedAccount } from '../../iam/decorators/check-expected-account.decorator';
import { AccountGuard } from '../../iam/guards/account.guard';
import { type AccountRequest, SessionService } from '../../iam/session.service';
import { PersonalCalendarService } from './personal-calendar.service';

@Controller('users/me/calendar')
export class PersonalCalendarController {
  constructor(
    private readonly calendar: PersonalCalendarService,
    private readonly sessions: SessionService,
    private readonly settings: Settings,
  ) {}

  @Get()
  @UseGuards(AccountGuard)
  status(@Req() request: AccountRequest) {
    return this.calendar.status(request.account.user.id);
  }

  @Post('connect')
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  connect(@Req() request: AccountRequest) {
    return this.calendar.begin(request.account);
  }

  @Delete()
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  disconnect(@Req() request: AccountRequest) {
    return this.calendar.disconnect(request.account.user.id);
  }

  @Get('callback')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async callback(@Req() request: Request, @Res() response: Response) {
    const { state, code, error } = request.query;
    const connection = await this.sessions.readIdentity(request)
      .then(account => this.calendar.complete(account, state, code, error))
      .catch(() => false);
    const target = new URL('/dashboard/profile', this.settings.appUrl);
    target.searchParams.set('calendar', connection ? 'connected' : 'error');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.redirect(303, target.toString());
  }
}
