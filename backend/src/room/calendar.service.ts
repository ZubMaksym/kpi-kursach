import { Injectable } from '@nestjs/common';
import { GoogleAccessToken } from '../common/google-access-token';
import { calendarEventEnd } from './calendar-invitation';

export type CalendarStatus = 'synced' | 'disabled' | 'failed';

@Injectable()
export class CalendarService {
  private readonly calendarId = process.env.GOOGLE_CALENDAR_ID;
  private readonly accessToken = process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  private readonly authorization?: GoogleAccessToken;

  constructor() {
    const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret,
      GOOGLE_CALENDAR_REFRESH_TOKEN: refreshToken } = process.env;
    if (clientId && clientSecret && refreshToken) {
      this.authorization = new GoogleAccessToken({ clientId, clientSecret, refreshToken });
    }
  }

  get enabled() {
    return !!this.calendarId && !!(this.authorization || this.accessToken);
  }

  private get endpoint() {
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(this.calendarId!)}/events`;
  }

  async insert(room: { id: string; title: string }, startsAt: Date, inviteUrl: string, endsAt = calendarEventEnd(startsAt)) {
    const eventId = room.id.replace(/-/g, '');
    const endpoint = this.endpoint;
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
        const response = await this.request(endpoint, 2500, { method: 'POST', body });
        await response.body?.cancel();
        if (response.ok) return eventId;
        if (response.status === 409) {
          const existing = await this.request(`${endpoint}/${eventId}`, 2500);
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

  async remove(roomId: string) {
    if (!this.enabled) return false;
    try {
      const eventId = roomId.replace(/-/g, '');
      const response = await this.request(`${this.endpoint}/${eventId}`, 3500, { method: 'DELETE' });
      await response.body?.cancel();
      return response.ok || response.status === 404 || response.status === 410;
    } catch {
      return false;
    }
  }

  private async request(url: string, timeout: number, init?: Pick<RequestInit, 'method' | 'body'>) {
    const oauth = this.authorization;
    const token = oauth ? await oauth.get() : this.accessToken!;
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
