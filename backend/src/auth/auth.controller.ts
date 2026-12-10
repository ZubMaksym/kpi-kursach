import { apiError } from '../common/http-errors';
import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { EmailInput } from '../common/input';
import { LoginInput, RegisterInput, ResetInput } from './auth.dto';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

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
    await this.auth.logout(await this.sessions.readAccount(request));
    this.sessions.clearAccount(response);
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
