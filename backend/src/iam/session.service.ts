import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { parseCookie } from 'cookie';
import { randomUUID } from 'node:crypto';
import type { Request, Response, CookieOptions } from 'express';
import { createClient } from 'redis';

import { apiError } from '../common/errors/http-errors';
import { uuidPattern } from '../common/validation/identifiers';
import { Settings } from '../config/settings';
import { PrismaService } from '../database/prisma.service';
import { Prisma, type User } from '../generated/prisma/client';

export const accountCookie = 'conference_session';
const guestCookie = 'conference_guest';
export const accountLifetime = 7 * 24 * 60 * 60;
const guestLifetime = 30 * 24 * 60 * 60;
const issuer = 'conference-backend';
const redisTimeout = 500;

export const publicUserSelect = { id: true, name: true, email: true, avatarVersion: true, emailVerifiedAt: true };
type AccountProfile = Pick<User, keyof typeof publicUserSelect>;
export type AccountIdentity = { id: string; user: { id: string } };
export type AccountSession = { id: string; user: AccountProfile };
export type AccountRequest = Request & { account: AccountIdentity };

type Claims = { sub?: string; sid?: string; exp?: number; v?: unknown };
type AccountClaims = { sub: string; sid: string; exp: number; v: 1 | 2 | 3 };

@Injectable()
export class SessionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionService.name);
  private readonly cookieOptions: CookieOptions;
  private readonly redis?: ReturnType<typeof createClient>;
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    settings: Settings,
  ) {
    this.cookieOptions = { httpOnly: true, sameSite: 'lax', secure: settings.appUrl.protocol === 'https:', path: '/' };

    if (settings.authRedisUrl) {
      this.redis = createClient({
        url: settings.authRedisUrl,
        disableOfflineQueue: true,
        commandOptions: { timeout: redisTimeout },
        socket: { connectTimeout: 2000 },
      });
      this.redis.on('error', () => this.logger.warn('Session grant store unavailable. Using database checks.'));
    }
  }

  onModuleInit() {
    void this.redis?.connect().catch(() => this.logger.warn('Could not connect to the session grant store.'));

    this.cleanupTimer = setInterval(() => {
      void this.db.$executeRaw`DELETE FROM "RevokedSession"
        WHERE "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')`
        .catch(() => this.logger.warn('Could not prune expired session revocations.'));
    }, 60 * 60 * 1000).unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
    if (this.redis?.isOpen) this.redis.destroy();
  }

  // Called before the database transaction commits. The caller releases the JWT only after commit.
  async accountToken(userId: string, session: { id: string; expiresAt: Date }) {
    const exp = Math.floor(session.expiresAt.getTime() / 1000);
    let v = 2;
    if (this.redis?.isReady) {
      try {
        await this.redis.set(grantKey(session.id), userId, { EXAT: exp });
        v = 3;
      } catch {
        // A timed-out grant, even if delivered, is never trusted by this v2 token.
      }
    }

    return this.jwt.sign({ sub: userId, sid: session.id, exp, v }, { issuer, audience: 'account' });
  }

  // The caller holds the user lock and must abort the revocation transaction if deletion is uncertain.
  async revokeGrants(sessionIds: string[]) {
    if (!this.redis || sessionIds.length === 0) return;

    try {
      await this.redis.del(sessionIds.map(grantKey));
    } catch {
      throw apiError(503, 'SESSION_REVOCATION_UNAVAILABLE', 'Could not end the session. Try again later.');
    }
  }

  writeAccount(response: Response, token: string) {
    response.cookie(accountCookie, token, { ...this.cookieOptions, maxAge: accountLifetime * 1000 });
  }

  clearAccount(response: Response) {
    response.clearCookie(accountCookie, this.cookieOptions);
  }

  async readIdentity(request: Request): Promise<AccountIdentity | null> {
    const claims = this.accountClaims(request);
    if (!claims) return null;
    if (claims.v === 3 && this.redis?.isReady) {
      const granted = await this.redis.get(grantKey(claims.sid)).catch(() => null);
      if (granted === claims.sub) return { id: claims.sid, user: { id: claims.sub } };
    }
    if (claims.v === 1) {
      const current = await this.db.session.findFirst({
        where: { id: claims.sid, userId: claims.sub, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      return current ? { id: claims.sid, user: { id: claims.sub } } : null;
    }

    const [user] = await this.db.$queryRaw<{ id: string }[]>`SELECT "id" ${this.activeAccount(claims)}`;
    return user ? { id: claims.sid, user } : null;
  }

  async readAccount(request: Request): Promise<AccountSession | null> {
    const claims = this.accountClaims(request);
    if (!claims) return null;
    if (claims.v === 1) {
      return this.db.session.findFirst({
        where: { id: claims.sid, userId: claims.sub, expiresAt: { gt: new Date() } },
        select: { id: true, user: { select: publicUserSelect } },
      });
    }

    const [user] = await this.db.$queryRaw<AccountProfile[]>`SELECT "id", "name", "email", "avatarVersion", "emailVerifiedAt"
      ${this.activeAccount(claims)}`;
    return user ? { id: claims.sid, user } : null;
  }

  private activeAccount(claims: AccountClaims) {
    // Use the database clock for the expiry fence shared with tombstone creation and pruning.
    return Prisma.sql`FROM "User" WHERE "id" = ${claims.sub}::uuid
      AND to_timestamp(${claims.exp}::double precision) > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM "RevokedSession" WHERE "id" = ${claims.sid}::uuid)`;
  }

  accountClaims(request: Request): AccountClaims | null {
    const claims = this.read(request, accountCookie, 'account');
    if (typeof claims?.sub !== 'string' || !uuidPattern.test(claims.sub)
      || typeof claims.sid !== 'string' || !uuidPattern.test(claims.sid)
      || typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp)
      || (claims.v !== undefined && claims.v !== 2 && claims.v !== 3)) return null;
    return { sub: claims.sub, sid: claims.sid, exp: claims.exp, v: claims.v ?? 1 };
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

function grantKey(id: string) {
  return `conference:auth:session:${id}`;
}

export function requireAccount<T extends AccountIdentity>(account: T | null): T {
  if (!account) throw apiError(401, 'AUTH_REQUIRED', 'Sign in to your account.');
  return account;
}

export function publicUser(user: AccountProfile) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    avatarUrl: user.avatarVersion ? `/api/users/me/avatar?v=${user.avatarVersion}` : null,
  };
}
