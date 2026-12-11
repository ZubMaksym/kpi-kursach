import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Audit } from '../audit/audit.service';
import { apiError } from '../common/errors/http-errors';
import { TransportEvents } from '../common/events/transport-events';
import { Settings } from '../config/settings';
import { prismaError, PrismaService } from '../database/prisma.service';
import { Mail } from '../integrations/mail/mail.service';
import type { LoginInput } from './dto/login.dto';
import type { RegisterInput } from './dto/register.dto';
import type { ResetInput } from './dto/reset.dto';
import { checkPassword } from './password-policy';
import { accountLifetime, type AccountIdentity, publicUser, publicUserSelect, SessionService } from './session.service';

export const passwordCost = 12;
const dummyHash = '$2b$12$YAmMty.IDupwfiDbflxM5O5bHUQqWofUhJlOt878CyYANAC4hGTgO';
const resetLifetime = 30 * 60 * 1000;
const verificationLifetime = 24 * 60 * 60 * 1000;
const verificationCooldown = 60 * 1000;

export const digest = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionService,
    private readonly mail: Mail,
    private readonly settings: Settings,
    private readonly audit: Audit,
    private readonly events: TransportEvents,
  ) {}

  async register(input: RegisterInput) {
    checkPassword(input.password);

    const passwordHash = await bcrypt.hash(input.password, passwordCost);
    const session = newSession();
    const verification = newVerification();

    try {
      const result = await this.db.$transaction(async db => {
        const user = await db.user.create({
          data: {
            email: input.email, name: input.name, passwordHash,
            sessions: { create: session }, emailVerification: { create: verification.record },
          },
          select: publicUserSelect,
        });

        return { user: publicUser(user), token: await this.sessions.accountToken(user.id, session) };
      });

      void this.sendVerification(input.email, verification.token)
        .catch(() => this.audit.write('auth.verification_mail_failed'));
      this.audit.write('auth.register');

      return result;
    } catch (error) {
      if (prismaError(error, 'P2002')) throw apiError(409, 'EMAIL_ALREADY_REGISTERED', 'This email address is already registered.');
      throw error;
    }
  }

  async login(input: LoginInput) {
    const user = await this.db.user.findUnique({ where: { email: input.email }, select: { id: true, passwordHash: true } });
    const validLength = Buffer.byteLength(input.password, 'utf8') <= 72 && !input.password.includes('\0');
    const validPassword = await bcrypt.compare(validLength ? input.password : '', user?.passwordHash || dummyHash);
    if (!user || !validLength || !validPassword) {
      this.audit.write('auth.login_denied');
      throw loginDenied();
    }

    const session = newSession();

    try {
      const result = await this.db.$transaction(async db => {
        // Hold the account row lock before publishing grants, as in revocation paths.
        const locked = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User"
          WHERE "id" = ${user.id}::uuid AND "passwordHash" = ${user.passwordHash} FOR UPDATE`;
        if (!locked.length) throw loginDenied();

        const updated = await db.user.update({
          where: { id: user.id },
          data: { sessions: { create: session, deleteMany: { expiresAt: { lte: new Date() } } } },
          select: publicUserSelect,
        });

        return { user: publicUser(updated), token: await this.sessions.accountToken(user.id, session) };
      });
      this.audit.write('auth.login');

      return result;
    } catch (error) {
      if (prismaError(error, 'P2025')) throw loginDenied();
      throw error;
    }
  }

  async logout(session: AccountIdentity | null) {
    if (!session) return;

    await this.db.$transaction(async (db) => {
      const userId = session.user.id;
      await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const deleted = await db.session.deleteMany({ where: { id: session.id, userId } });
      if (deleted.count) await this.sessions.revokeGrants([session.id]);
    });

    this.events.emit('revoked', { sessionIds: [session.id] });
    this.audit.write('auth.logout');
  }

  async verifyEmail(token: string) {
    const tokenDigest = digest(token);
    const verification = await this.db.emailVerification.findUnique({
      where: { digest: tokenDigest }, select: { userId: true },
    });
    if (!verification) throw invalidVerification();

    await this.db.$transaction(async db => {
      const [user] = await db.$queryRaw<{ emailVerifiedAt: Date | null }[]>`SELECT "emailVerifiedAt"
        FROM "User" WHERE "id" = ${verification.userId}::uuid FOR UPDATE`;
      if (!user) throw invalidVerification();

      const current = await db.emailVerification.findUnique({ where: { digest: tokenDigest } });
      if (!current) throw invalidVerification();
      if (current.usedAt && user.emailVerifiedAt) return;

      const now = new Date();
      if (current.usedAt || current.expiresAt <= now) throw invalidVerification();

      await db.emailVerification.update({ where: { digest: tokenDigest }, data: { usedAt: now } });
      await db.user.update({
        where: { id: verification.userId }, data: { emailVerifiedAt: user.emailVerifiedAt ?? now },
      });
    });
  }

  async resendVerification(userId: string) {
    const delivery = await this.db.$transaction(async db => {
      const [user] = await db.$queryRaw<{ email: string; emailVerifiedAt: Date | null }[]>`SELECT "email", "emailVerifiedAt"
        FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      if (!user) throw apiError(401, 'AUTH_REQUIRED', 'Sign in to your account.');
      if (user.emailVerifiedAt) return null;

      const existing = await db.emailVerification.findUnique({ where: { userId }, select: { sentAt: true } });
      if (existing && Date.now() - existing.sentAt.getTime() < verificationCooldown) {
        throw apiError(429, 'VERIFICATION_RATE_LIMITED', 'Wait one minute before requesting another verification email.');
      }

      const verification = newVerification();
      await db.emailVerification.upsert({
        where: { userId },
        create: { userId, ...verification.record },
        update: { ...verification.record, usedAt: null },
      });

      return { email: user.email, token: verification.token };
    });

    if (delivery) await this.sendVerification(delivery.email, delivery.token);
  }

  private async sendVerification(email: string, token: string) {
    const url = new URL('/verify-email', this.settings.appUrl);
    url.searchParams.set('token', token);

    await this.mail.send(email, 'Підтвердження електронної пошти',
      `Підтвердьте електронну пошту протягом 24 годин: ${url}\nЯкщо ви цього не просили, проігноруйте лист.`);
  }

  async forgot(email: string) {
    const user = await this.db.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) return;

    const token = randomBytes(32).toString('base64url');

    try {
      await this.db.$transaction(async (db) => {
        await db.user.update({ where: { id: user.id }, data: { updatedAt: new Date() }, select: { id: true } });
        await db.passwordReset.deleteMany({ where: { userId: user.id } });
        await db.passwordReset.create({
          data: { userId: user.id, digest: digest(token), expiresAt: new Date(Date.now() + resetLifetime) },
        });
      });
    } catch (error) {
      if (prismaError(error, 'P2025')) return;
      throw error;
    }

    const url = new URL('/reset-password', this.settings.appUrl);
    url.searchParams.set('token', token);
    void this.mail.send(email, 'Відновлення пароля', `Відновіть пароль протягом 30 хвилин: ${url}\nЯкщо ви цього не просили, проігноруйте лист.`)
      .catch(() => this.audit.write('auth.reset_mail_failed'));
  }

  async reset(input: ResetInput) {
    checkPassword(input.password);
    const tokenDigest = digest(input.token);
    const token = await this.db.passwordReset.findUnique({ where: { digest: tokenDigest } });
    if (!token || token.usedAt || token.expiresAt <= new Date()) throw invalidReset();

    const passwordHash = await bcrypt.hash(input.password, passwordCost);
    const revoked = await this.db.$transaction(async (db) => {
      // Take the account row lock before touching reset tokens, as in forgot().
      const update = await db.user.updateMany({ where: { id: token.userId }, data: { passwordHash } });
      if (!update.count) throw invalidReset();

      const now = new Date();
      const result = await db.passwordReset.updateMany({
        where: { digest: tokenDigest, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (result.count !== 1) throw invalidReset();

      const sessions = await db.session.findMany({ where: { userId: token.userId }, select: { id: true } });
      await this.sessions.revokeGrants(sessions.map(({ id }) => id));
      await db.session.deleteMany({ where: { userId: token.userId } });

      return sessions.map(({ id }) => id);
    });

    this.events.emit('revoked', { sessionIds: revoked });
    this.audit.write('auth.reset');
  }
}

function newVerification() {
  const token = randomBytes(32).toString('base64url');
  const sentAt = new Date();
  return { token, record: { digest: digest(token), sentAt, expiresAt: new Date(sentAt.getTime() + verificationLifetime) } };
}

function invalidVerification() {
  return apiError(400, 'INVALID_VERIFICATION_TOKEN', 'The verification link is invalid or has expired.');
}

function newSession() {
  return { id: randomUUID(), expiresAt: new Date(Date.now() + accountLifetime * 1000) };
}

function loginDenied() { return apiError(401, 'INVALID_CREDENTIALS', 'The email address or password is incorrect.'); }

function invalidReset() { return apiError(400, 'INVALID_RESET_TOKEN', 'The password reset link is invalid or has expired.'); }
