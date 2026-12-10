import { apiError } from '../common/http-errors';
import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Audit } from '../common/audit';
import { checkPassword } from '../common/input';
import { Mail } from '../common/mail';
import { prismaError, PrismaService } from '../common/prisma';
import { Settings } from '../common/settings';
import { TransportEvents } from '../common/transport-events';
import type { LoginInput, RegisterInput, ResetInput } from './auth.dto';
import { accountLifetime, type AccountSession, publicUser, SessionService } from './session.service';

export const passwordCost = 12;
const dummyHash = '$2b$12$YAmMty.IDupwfiDbflxM5O5bHUQqWofUhJlOt878CyYANAC4hGTgO';
const resetLifetime = 30 * 60 * 1000;
const userSelect = { id: true, name: true, email: true, avatarVersion: true };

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
    try {
      const user = await this.db.user.create({
        data: { email: input.email, name: input.name, passwordHash, sessions: { create: session } },
        select: userSelect,
      });
      this.audit.write('auth.register');
      return { user: publicUser(user), token: this.sessions.accountToken(user.id, session.id) };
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
      const updated = await this.db.user.update({
        where: { id: user.id, passwordHash: user.passwordHash },
        data: { sessions: { create: session, deleteMany: { expiresAt: { lte: new Date() } } } },
        select: userSelect,
      });
      this.audit.write('auth.login');
      return { user: publicUser(updated), token: this.sessions.accountToken(user.id, session.id) };
    } catch (error) {
      if (prismaError(error, 'P2025')) throw loginDenied();
      throw error;
    }
  }

  async logout(session: AccountSession | null) {
    if (!session) return;
    await this.db.session.deleteMany({ where: { id: session.id } });
    this.events.emit('revoked', { sessionIds: [session.id] });
    this.audit.write('auth.logout');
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
      await db.session.deleteMany({ where: { userId: token.userId } });
      return sessions.map(({ id }) => id);
    });
    this.events.emit('revoked', { sessionIds: revoked });
    this.audit.write('auth.reset');
  }
}

function newSession() {
  return { id: randomUUID(), expiresAt: new Date(Date.now() + accountLifetime * 1000) };
}

function loginDenied() { return apiError(401, 'INVALID_CREDENTIALS', 'The email address or password is incorrect.'); }
function invalidReset() { return apiError(400, 'INVALID_RESET_TOKEN', 'The password reset link is invalid or has expired.'); }
