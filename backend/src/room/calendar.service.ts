import { Injectable } from '@nestjs/common';

export type CalendarStatus = 'synced' | 'disabled' | 'failed';

@Injectable()
export class CalendarService {
  private readonly calendarId = process.env.GOOGLE_CALENDAR_ID;
  private readonly accessToken = process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;

  get enabled() {
    return !!this.calendarId && !!this.accessToken;
  }

  private get endpoint() {
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(this.calendarId!)}/events`;
  }

  async insert(room: { id: string; title: string }, startsAt: Date, inviteUrl: string) {
    const eventId = room.id.replace(/-/g, '');
    const endpoint = this.endpoint;
    const headers = { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' };
    const body = JSON.stringify({
      id: eventId,
      summary: room.title,
      location: inviteUrl,
      start: { dateTime: startsAt.toISOString() },
      end: { dateTime: new Date(startsAt.getTime() + 3600000).toISOString() },
    });

    // A deterministic ID makes a retry safe when the remote response was lost.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(2500),
        });
        await response.body?.cancel();
        if (response.ok) return eventId;
        if (response.status === 409) {
          const existing = await fetch(`${endpoint}/${eventId}`, {
            headers, redirect: 'error', signal: AbortSignal.timeout(2500),
          });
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
    try {
      const eventId = roomId.replace(/-/g, '');
      const response = await fetch(`${this.endpoint}/${eventId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${this.accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      });
      await response.body?.cancel();
      return response.ok || response.status === 404 || response.status === 410;
    } catch {
      return false;
    }
  }
}
