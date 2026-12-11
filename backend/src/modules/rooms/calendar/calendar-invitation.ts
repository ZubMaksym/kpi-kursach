export const defaultMeetingDurationMs = 60 * 60 * 1000;

export function calendarEventEnd(startsAt: Date) {
  return new Date(startsAt.getTime() + defaultMeetingDurationMs);
}

function calendarDate(date: Date) {
  return date.toISOString().replace(/[-:]|\.\d{3}/g, '');
}

function calendarText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([;,])/g, '\\$1');
}

function foldCalendarLine(value: string) {
  let result = '';
  let length = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char);
    if (length + size > 75) {
      result += '\r\n ';
      length = 1;
    }
    result += char;
    length += size;
  }

  return result;
}

export function calendarInvitation(
  room: { id: string; title: string; createdAt: Date }, startsAt: Date, inviteUrl: string,
  endsAt = calendarEventEnd(startsAt),
) {
  const start = calendarDate(startsAt);
  const end = calendarDate(endsAt);
  const description = `Приєднатися до зустрічі: ${inviteUrl}`;
  const googleUrl = new URL('https://calendar.google.com/calendar/render');
  googleUrl.search = new URLSearchParams({
    action: 'TEMPLATE', text: room.title, dates: `${start}/${end}`, details: description, location: inviteUrl,
  }).toString();

  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VideoConfPro//Conference Invitations//UK',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${room.id}@${new URL(inviteUrl).hostname}`,
    `DTSTAMP:${calendarDate(room.createdAt)}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${calendarText(room.title)}`,
    `DESCRIPTION:${calendarText(description)}`,
    `URL:${inviteUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(foldCalendarLine).join('\r\n');

  return {
    googleUrl: googleUrl.href,
    attachment: { filename: 'videoconf.ics', content, contentType: 'text/calendar; charset=utf-8' },
  };
}
