const dateFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' });
const dayFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' });

export function meetingKindName(kind?: 'meeting' | 'interview') {
  return kind === 'interview' ? 'Інтерв’ю' : 'Зустріч';
}

export function meetingRoleName(room: { isHost: boolean; isModerator?: boolean }) {
  return room.isHost ? 'Організатор' : room.isModerator ? 'Модератор' : 'Учасник';
}

type MeetingRole = { id: string; isHost: boolean; isModerator?: boolean };

export function canModerateParticipant(actor: MeetingRole, target: MeetingRole) {
  return actor.id !== target.id && !target.isHost && (actor.isHost || Boolean(actor.isModerator && !target.isModerator));
}

export function summarizeRoomSchedule(rooms: ReadonlyArray<{ startsAt: string | null; endedAt: string | null }>, now = new Date()) {
  const today = now.toDateString();
  const totals = { today: 0, scheduled: 0, quick: 0, completed: 0 };
  for (const room of rooms) {
    if (room.startsAt && new Date(room.startsAt).toDateString() === today) totals.today += 1;
    if (room.endedAt) totals.completed += 1;
    else if (room.startsAt) totals.scheduled += 1;
    else totals.quick += 1;
  }
  return totals;
}

export function displayDate(date: string) {
  return dateFormat.format(new Date(date));
}

export function displayTime(date: string) {
  return timeFormat.format(new Date(date));
}

export function scheduledEnd(startsAt: string, endsAt?: string | null) {
  return endsAt ?? new Date(new Date(startsAt).getTime() + 60 * 60_000).toISOString();
}

export function displayMeetingRange(startsAt: string, endsAt?: string | null) {
  const start = new Date(startsAt);
  const end = new Date(scheduledEnd(startsAt, endsAt));
  if (start.toDateString() === end.toDateString()) {
    return `${dayFormat.format(start)}, ${timeFormat.format(start)}–${timeFormat.format(end)}`;
  }
  return `${dateFormat.format(start)} — ${dateFormat.format(end)}`;
}

export function defaultEndInput(start: string) {
  const value = parseLocalDateTime(start);
  if (!value) return '';
  const end = new Date(value.getTime() + 60 * 60_000);
  const localInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const input = localInput(end);
  const parsed = parseLocalDateTime(input);
  // A datetime-local input cannot select the second occurrence of a repeated wall time.
  if (parsed && parsed < end && parsed.getTimezoneOffset() !== end.getTimezoneOffset()) {
    return localInput(new Date(end.getTime() + (end.getTimezoneOffset() - parsed.getTimezoneOffset()) * 60_000));
  }
  return input;
}

export function displayBytes(size: number) {
  if (size < 1024) return `${size} Б`;
  if (size < 1024 ** 2) return `${Math.round(size / 1024)} КБ`;
  return `${(size / 1024 ** 2).toLocaleString('uk-UA', { maximumFractionDigits: 1 })} МБ`;
}

export function displayDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export function roomPath(code: string) {
  return `/rooms/${encodeURIComponent(code)}`;
}

export function extractRoomCode(input: string) {
  const value = input.trim();
  const path = value.match(/^(?:https?:\/\/[^/]+)?\/rooms\/([^/?#]+)\/?(?:[?#].*)?$/iu);
  const code = (path?.[1] ?? value).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{2,63}$/u.test(code) ? code : null;
}

export async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}

export function explainMediaError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Браузер не надав доступ до пристрою. Перевірте дозволи сайту.';
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return 'Потрібний пристрій не знайдено.';
    if (error.name === 'NotReadableError') return 'Не вдалося зчитати пристрій. Можливо, його використовує інша програма.';
  }
  return 'Не вдалося ввімкнути пристрій. Перевірте налаштування або продовжте без нього.';
}

export function parseLocalDateTime(value: string): Date | null {
  const parts = /^(\d{4,})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!parts) return null;
  const [, year, month, day, hour, minute, second = '0', fraction = ''] = parts;
  const result = new Date(value);
  // Date normalizes a skipped daylight-saving hour. Accept only the wall time entered.
  if (result.getFullYear() !== Number(year) || result.getMonth() + 1 !== Number(month)
    || result.getDate() !== Number(day) || result.getHours() !== Number(hour)
    || result.getMinutes() !== Number(minute) || result.getSeconds() !== Number(second)
    || result.getMilliseconds() !== Number(fraction.padEnd(3, '0'))) return null;
  return result;
}
