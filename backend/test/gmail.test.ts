import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Mail } from '../src/integrations/mail/mail.service';

const gmailEnv = {
  GMAIL_FROM: 'VideoConfPro <sender@example.test>',
  GMAIL_CLIENT_ID: 'test-client',
  GMAIL_CLIENT_SECRET: 'test-secret',
  GMAIL_REFRESH_TOKEN: 'test-refresh',
};

function configureGmail(t: TestContext) {
  for (const [key, value] of Object.entries(gmailEnv)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  return new Mail();
}

test('Gmail sends MIME over HTTPS and shares token refresh for concurrent requests', async t => {
  const mail = configureGmail(t);
  let refreshes = 0;
  const messages: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    if (url === 'https://oauth2.googleapis.com/token') {
      refreshes++;
      const body = init.body as URLSearchParams;
      assert.equal(body.get('grant_type'), 'refresh_token');
      assert.equal(body.get('refresh_token'), gmailEnv.GMAIL_REFRESH_TOKEN);
      assert.equal(body.get('client_id'), gmailEnv.GMAIL_CLIENT_ID);
      assert.equal(body.get('client_secret'), gmailEnv.GMAIL_CLIENT_SECRET);
      return Response.json({ access_token: 'test-access-token', expires_in: 3600 });
    }
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-access-token');
    const { raw } = JSON.parse(init.body as string);
    assert.match(raw, /^[A-Za-z0-9_-]+$/);
    messages.push(Buffer.from(raw, 'base64url').toString('utf8'));
    return Response.json({ id: `message-${messages.length}` });
  });

  await Promise.all([
    mail.send('guest@example.test', 'Meeting invite', 'Запрошення на зустріч', {
      html: '<a href="https://calendar.google.com/calendar/render?action=TEMPLATE">Додати в Google Calendar</a>',
      attachments: [{ filename: 'videoconf.ics', content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', contentType: 'text/calendar; charset=utf-8' }],
    }),
    mail.send('account@example.test', 'Password reset', 'Відновлення пароля'),
  ]);
  assert.equal(refreshes, 1);
  assert.equal(messages.length, 2);
  assert.ok(messages.some(message => message.includes('To: guest@example.test\r\n')));
  assert.ok(messages.some(message => message.includes('To: account@example.test\r\n')));
  assert.ok(messages.every(message => message.includes(`From: ${gmailEnv.GMAIL_FROM}\r\n`)));
  assert.ok(messages.every(message => message.includes('Content-Type: text/plain; charset=utf-8')));
  const invite = messages.find(message => message.includes('To: guest@example.test\r\n'))!;
  assert.match(invite, /Content-Type: text\/html/);
  assert.match(invite, /Content-Disposition: attachment; filename=videoconf\.ics/);
  assert.match(invite, /Content-Type: text\/calendar; charset=utf-8/);
  const reset = messages.find(message => message.includes('To: account@example.test\r\n'))!;
  assert.doesNotMatch(reset, /Content-Disposition: attachment/);
});

test('Gmail send failure hides provider details and refreshes on the next request after 401', async t => {
  const mail = configureGmail(t);
  let refreshes = 0;
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: `test-access-${++refreshes}`, expires_in: 3600 });
    }
    return ++sends === 1 ? new Response('private provider error', { status: 401 }) : Response.json({ id: 'sent' });
  });

  await assert.rejects(mail.send('guest@example.test', 'Invite', 'Test'), {
    message: 'The mail service did not accept the message. Try again later.',
  });
  assert.equal(sends, 1);
  await mail.send('guest@example.test', 'Invite', 'New request');
  assert.equal(refreshes, 2);
  assert.equal(sends, 2);
});

test('Gmail authorization failure does not submit a message', async t => {
  const mail = configureGmail(t);
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    return Response.json({ error: 'invalid_grant' }, { status: 400 });
  });
  await assert.rejects(mail.send('guest@example.test', 'Invite', 'Test'), {
    message: 'The mail service did not accept the message. Try again later.',
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});
