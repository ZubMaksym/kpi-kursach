import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { EmailInput } from '../common/dto/email.dto';
import { apiError } from '../common/errors/http-errors';
import { AuthService } from './auth.service';
import { CheckExpectedAccount } from './decorators/check-expected-account.decorator';
import { LoginInput } from './dto/login.dto';
import { RegisterInput } from './dto/register.dto';
import { ResetInput } from './dto/reset.dto';
import { VerificationInput } from './dto/verification.dto';
import { assertExpectedAccount } from './expected-account';
import { AccountGuard } from './guards/account.guard';
import { type AccountRequest, SessionService } from './session.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService) {}

  @Get('verify')
  @HttpCode(204)
  @SkipThrottle()
  verify(@Req() request: Request) {
    if (!this.sessions.accountClaims(request)) throw apiError(401, 'AUTH_REQUIRED', 'Sign in to your account.');
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async register(@Body() input: RegisterInput, @Res({ passthrough: true }) response: Response) {
    const { user, token } = await this.auth.register(input);
    this.sessions.writeAccount(response, token);
    return user;
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  async login(@Body() input: LoginInput, @Res({ passthrough: true }) response: Response) {
    const { user, token } = await this.auth.login(input);
    this.sessions.writeAccount(response, token);
    return user;
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const account = await this.sessions.readIdentity(request);
    assertExpectedAccount(request, account);
    await this.auth.logout(account);
    this.sessions.clearAccount(response);

    return { ok: true };
  }

  @Post('verify-email')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async verifyEmail(@Body() input: VerificationInput) {
    await this.auth.verifyEmail(input.token);
    return { ok: true };
  }

  @Post('resend-verification')
  @HttpCode(200)
  @UseGuards(AccountGuard)
  @CheckExpectedAccount()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async resendVerification(@Req() request: AccountRequest) {
    await this.auth.resendVerification(request.account.user.id);
    return { ok: true };
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async forgot(@Body() input: EmailInput) {
    await this.auth.forgot(input.email);
    return { ok: true };
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async reset(@Body() input: ResetInput, @Res({ passthrough: true }) response: Response) {
    await this.auth.reset(input);
    this.sessions.clearAccount(response);
    return { ok: true };
  }
}
