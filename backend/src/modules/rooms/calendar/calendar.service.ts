import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { GoogleAccessToken } from '../../../integrations/google/google-access-token';
import { googleCalendarsUrl, PersonalCalendarService } from '../../calendar/personal-calendar.service';
import { calendarEventEnd } from './calendar-invitation';

export type CalendarStatus = 'synced' | 'disabled' | 'failed';

type CalendarIdentity = { calendarId: string; calendarPersonal: boolean };
type CalendarTarget = CalendarIdentity & {
  authorization?: GoogleAccessToken;
  accessToken?: string;
  apiCalendarId?: string;
};

@Injectable()
export class CalendarService {
  private readonly calendarId = process.env.GOOGLE_CALENDAR_ID;
  private readonly accessToken = process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  private readonly authorization?: GoogleAccessToken;
  private readonly primaryIdentity?: string;

  constructor(private readonly personal?: PersonalCalendarService) {
    const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret,
      GOOGLE_CALENDAR_REFRESH_TOKEN: refreshToken } = process.env;
    if (clientId && clientSecret && refreshToken) {
      this.authorization = new GoogleAccessToken({ clientId, clientSecret, refreshToken });
    }
    if (this.calendarId === 'primary' && this.enabled) {
      const credential = this.authorization ? [clientId, clientSecret, refreshToken] : [this.accessToken];
      this.primaryIdentity = 'primary:' + createHash('sha256').update(JSON.stringify(credential)).digest('hex');
    }
  }

  get enabled() {
    return !!this.calendarId && !!(this.authorization || this.accessToken);
  }

  async targetFor(userId: string): Promise<CalendarTarget | undefined> {
    const connection = await this.personal?.connection(userId);
    if (connection) return { ...connection, calendarPersonal: true };
    return this.globalTarget();
  }

  private globalTarget(): CalendarTarget | undefined {
    if (!this.enabled) return undefined;
    return {
      // The legacy "primary" alias is meaningful only for the configured credential.
      calendarId: this.primaryIdentity ?? this.calendarId!,
      apiCalendarId: this.calendarId,
      calendarPersonal: false,
      authorization: this.authorization,
      accessToken: this.accessToken,
    };
  }

  private endpoint(target: CalendarTarget) {
    return `${googleCalendarsUrl}/${encodeURIComponent(target.apiCalendarId ?? target.calendarId)}/events`;
  }

  async insert(room: { id: string; title: string }, startsAt: Date, inviteUrl: string, endsAt = calendarEventEnd(startsAt), target = this.globalTarget()) {
    const eventId = room.id.replace(/-/g, '');
    if (!target?.authorization && !target?.accessToken) return null;

    const endpoint = this.endpoint(target);
    const body = JSON.stringify({
      id: eventId,
      summary: room.title,
      location: inviteUrl,
      start: { dateTime: startsAt.toISOString() },
      end: { dateTime: endsAt.toISOString() },
    });

    // A deterministic ID makes a retry safe when the remote response was lost.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.request(endpoint, 2500, target, { method: 'POST', body });
        await response.body?.cancel();
        if (response.ok) return eventId;
        if (response.status === 409) {
          const existing = await this.request(`${endpoint}/${eventId}`, 2500, target);
          if (existing.ok) {
            const event = await existing.json() as { id?: string; location?: string; status?: string };
            if (event.id === eventId && event.location === inviteUrl && event.status !== 'cancelled') return eventId;
          } else {
            await existing.body?.cancel();
          }
          break;
        }
        if (response.status < 500 && response.status !== 429) break;
      } catch {
        // A timeout or connection failure can arrive after Google has stored the event.
      }
    }

    return null;
  }

  async remove(roomId: string, target = this.globalTarget(), expectedLocation?: string) {
    if (!target?.authorization && !target?.accessToken) return false;

    try {
      const eventId = roomId.replace(/-/g, '');
      const url = `${this.endpoint(target)}/${eventId}`;
      if (expectedLocation) {
        const response = await this.request(url, 2500, target);
        if (!response.ok) {
          await response.body?.cancel();
          return response.status === 404 || response.status === 410;
        }

        const event = await response.json() as { id?: string; location?: string };
        if (event.id !== eventId || event.location !== expectedLocation) return false;
      }
      const response = await this.request(url, 3500, target, { method: 'DELETE' });
      await response.body?.cancel();

      return response.ok || response.status === 404 || response.status === 410;
    } catch {
      return false;
    }
  }

  async removeStored(
    roomId: string,
    calendarOwnerId: string | null,
    { calendarId, calendarPersonal }: { calendarId: string | null; calendarPersonal: boolean },
    inviteUrl: string,
  ) {
    if (calendarPersonal) {
      const connection = calendarOwnerId && await this.personal?.connection(calendarOwnerId);
      if (!connection || connection.calendarId !== calendarId) return false;
      return this.remove(roomId, { ...connection, calendarPersonal });
    }

    const target = this.globalTarget();
    if (!target) return false;
    // Legacy rows predate persisted targets. Confirm the event before deleting it with shared credentials.
    if (!calendarId) return this.remove(roomId, target, inviteUrl);
    if (target.calendarId !== calendarId) return false;
    return this.remove(roomId, target);
  }

  private async request(url: string, timeout: number, target: CalendarTarget, init?: Pick<RequestInit, 'method' | 'body'>) {
    const oauth = target.authorization;
    const token = oauth ? await oauth.get() : target.accessToken!;
    const send = (accessToken: string) => fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    const response = await send(token);
    if (response.status !== 401 || !oauth) return response;

    await response.body?.cancel();
    oauth.invalidate(token);

    return send(await oauth.get());
  }
}
