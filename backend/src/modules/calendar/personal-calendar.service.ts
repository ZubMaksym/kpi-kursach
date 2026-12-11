import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

import { apiError } from '../../common/errors/http-errors';
import { PrismaService } from '../../database/prisma.service';
import type { AccountIdentity } from '../../iam/session.service';
import { GoogleAccessToken } from '../../integrations/google/google-access-token';

const eventsScope = 'https://www.googleapis.com/auth/calendar.events.owned';
const metadataScope = 'https://www.googleapis.com/auth/calendar.calendars.readonly';
const callbackPath = '/api/users/me/calendar/callback';
export const googleCalendarsUrl = 'https://www.googleapis.com/calendar/v3/calendars';
const stateLifetime = 10 * 60 * 1000;

type TokenBinding = { userId: string; calendarId: string };
type OAuthSettings = { clientId: string; clientSecret: string; redirectUri: string; key: Buffer };

@Injectable()
export class PersonalCalendarService {
  private readonly config = readConfig();

  constructor(private readonly db: PrismaService) {}

  async status(userId: string) {
    const connection = await this.db.calendarConnection.findUnique({ where: { userId }, select: { userId: true } });
    return { connected: !!connection, available: !!this.config };
  }

  async begin(account: AccountIdentity) {
    const config = this.config;
    if (!config) throw apiError(503, 'CALENDAR_UNAVAILABLE', 'Google Calendar is unavailable.');

    const state = randomBytes(32).toString('base64url');
    const data = {
      sessionId: account.id, digest: digest(state), expiresAt: new Date(Date.now() + stateLifetime), usedAt: null,
    };

    const userId = account.user.id;
    await this.db.calendarOAuthState.upsert({ where: { userId }, create: { userId, ...data }, update: data });

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: [eventsScope, metadataScope].join(' '),
      access_type: 'offline',
      prompt: 'consent select_account',
      state,
      code_challenge: createHash('sha256').update(verifier(config, state)).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();

    return { url: url.toString() };
  }

  async complete(account: AccountIdentity | null, state: unknown, code: unknown, error: unknown) {
    const config = this.config;
    if (!config || !account || typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) return false;

    const userId = account.user.id;
    const where = { userId, sessionId: account.id, digest: digest(state), expiresAt: { gt: new Date() } };
    const claimed = await this.db.calendarOAuthState.updateMany({ where: { ...where, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) return false;
    if (error !== undefined || typeof code !== 'string' || !code || code.length > 2048) return false;

    const token = await googleJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        code,
        code_verifier: verifier(config, state),
      }),
    }) as { access_token?: unknown; refresh_token?: unknown; scope?: unknown };
    if (!isToken(token.access_token) || !isToken(token.refresh_token) || typeof token.scope !== 'string') return false;

    const granted = token.scope.split(/\s+/);
    if (!granted.includes(eventsScope) || !granted.includes(metadataScope)) return false;

    const primary = await googleJson(`${googleCalendarsUrl}/primary`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    }) as { id?: unknown };
    if (typeof primary.id !== 'string' || !primary.id || primary.id === 'primary' || primary.id.length > 1024) return false;

    const data = { calendarId: primary.id, encryptedRefreshToken: encrypt(config.key, { userId, calendarId: primary.id }, token.refresh_token) };
    return this.db.$transaction(async transaction => {
      // Disconnect or a newer authorization can invalidate a callback during the Google exchange.
      const consumed = await transaction.calendarOAuthState.deleteMany({ where: { ...where, expiresAt: { gt: new Date() } } });
      if (!consumed.count) return false;
      await transaction.calendarConnection.upsert({ where: { userId }, create: { userId, ...data }, update: data });
      return true;
    });
  }

  async disconnect(userId: string) {
    await this.db.$transaction(async transaction => {
      await transaction.calendarOAuthState.deleteMany({ where: { userId } });
      await transaction.calendarConnection.deleteMany({ where: { userId } });
    });
    return { ok: true };
  }

  async connection(userId: string) {
    const connection = await this.db.calendarConnection.findUnique({ where: { userId } });
    if (!connection) return null;

    try {
      const config = this.config;
      if (config) {
        return {
          calendarId: connection.calendarId,
          authorization: new GoogleAccessToken({
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            refreshToken: decrypt(config.key, connection, connection.encryptedRefreshToken),
          }),
        };
      }
    } catch {
      // A lost or rotated key must not redirect a personal event to the shared calendar.
    }

    return { calendarId: connection.calendarId, authorization: undefined };
  }
}

function readConfig(): OAuthSettings | undefined {
  const clientId = process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_CALENDAR_OAUTH_REDIRECT_URI;
  const encoded = process.env.GOOGLE_CALENDAR_TOKEN_KEY;
  if (!clientId || !clientSecret || !redirectUri || !encoded) return undefined;

  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) return undefined;

  try {
    const uri = new URL(redirectUri);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname);
    if ((uri.protocol !== 'https:' && !(uri.protocol === 'http:' && local))
      || uri.pathname !== callbackPath || uri.username || uri.password || uri.search || uri.hash) return undefined;
    if (process.env.APP_URL && new URL(process.env.APP_URL).origin !== uri.origin) return undefined;
  } catch {
    return undefined;
  }

  return { clientId, clientSecret, redirectUri, key };
}

function digest(state: string) {
  return createHash('sha256').update(state).digest('hex');
}

function verifier({ key }: OAuthSettings, state: string) {
  return createHmac('sha256', key).update('google-calendar-pkce:').update(state).digest('base64url');
}

async function googleJson(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Google Calendar authorization failed.');
  }
  return response.json();
}

function isToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 8192;
}

function additionalData({ userId, calendarId }: TokenBinding) {
  return Buffer.from(JSON.stringify([userId, calendarId]), 'utf8');
}

function encrypt(key: Buffer, binding: TokenBinding, token: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(additionalData(binding));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function decrypt(key: Buffer, binding: TokenBinding, token: string) {
  const data = Buffer.from(token, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(additionalData(binding));
  decipher.setAuthTag(data.subarray(12, 28));

  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
