import { apiError } from '../common/http-errors';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { parseCookie } from 'cookie';
import { randomUUID } from 'node:crypto';
import type { Request, Response, CookieOptions } from 'express';
import { uuidPattern } from '../common/input';
import { PrismaService } from '../common/prisma';
import { Settings } from '../common/settings';

export const accountCookie = 'conference_session';
const guestCookie = 'conference_guest';
export const accountLifetime = 7 * 24 * 60 * 60;
const guestLifetime = 30 * 24 * 60 * 60;
const issuer = 'conference-backend';

const sessionSelect = {
  id: true,
  user: { select: { id: true, name: true, email: true, avatarVersion: true } },
};

type Claims = { sub?: string; sid?: string; exp?: number };

@Injectable()
export class SessionService {
  private readonly cookieOptions: CookieOptions;

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    settings: Settings,
  ) {
    this.cookieOptions = { httpOnly: true, sameSite: 'lax', secure: settings.appUrl.protocol === 'https:', path: '/' };
  }

  accountToken(userId: string, sid: string) {
    return this.jwt.sign({ sub: userId, sid }, { issuer, audience: 'account', expiresIn: accountLifetime });
  }

  writeAccount(response: Response, token: string) {
    response.cookie(accountCookie, token, { ...this.cookieOptions, maxAge: accountLifetime * 1000 });
  }

  clearAccount(response: Response) {
    response.clearCookie(accountCookie, this.cookieOptions);
  }

  async readAccount(request: Request) {
    const claims = this.accountClaims(request);
    if (!claims) return null;
    return this.db.session.findFirst({
      where: { id: claims.sid, userId: claims.sub, expiresAt: { gt: new Date() } },
      select: sessionSelect,
    });
  }

  accountClaims(request: Request) {
    const claims = this.read(request, accountCookie, 'account');
    if (typeof claims?.sub !== 'string' || !uuidPattern.test(claims.sub)
      || typeof claims.sid !== 'string' || !uuidPattern.test(claims.sid)) return null;
    return { sub: claims.sub, sid: claims.sid };
  }

  guestId(request: Request, response: Response) {
    const existing = this.readGuestId(request);
    if (existing) return existing;
    const id = randomUUID();
    const token = this.jwt.sign({ sub: id }, { issuer, audience: 'guest', expiresIn: guestLifetime });
    response.cookie(guestCookie, token, { ...this.cookieOptions, maxAge: guestLifetime * 1000 });
    return id;
  }

  readGuestId(request: Request) {
    const claims = this.read(request, guestCookie, 'guest');
    return typeof claims?.sub === 'string' && uuidPattern.test(claims.sub) ? claims.sub : null;
  }

  private read(request: Request, cookie: string, audience: string): Claims | null {
    const token = parseCookie(request.headers.cookie || '')[cookie];
    if (!token) return null;
    try {
      const claims = this.jwt.verify<Claims>(token, { issuer, audience, algorithms: ['HS256'] });
      return typeof claims.exp === 'number' ? claims : null;
    } catch {
      return null;
    }
  }
}

export type AccountSession = NonNullable<Awaited<ReturnType<SessionService['readAccount']>>>;
export type AccountRequest = Request & { account: AccountSession };

export function requireAccount(account: AccountSession | null): AccountSession {
  if (!account) throw apiError(401, 'AUTH_REQUIRED', 'Sign in to your account.');
  return account;
}

export function publicUser(user: AccountSession['user']) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarVersion ? `/api/users/me/avatar?v=${user.avatarVersion}` : null,
  };
}
