import nodemailer from 'nodemailer';
import { GoogleAccessToken, type GoogleOAuthConfig } from './google-access-token';

export class Gmail {
  private readonly composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  private readonly authorization: GoogleAccessToken;

  constructor(private readonly config: GoogleOAuthConfig & { from: string }) {
    this.authorization = new GoogleAccessToken(config);
  }

  async send(to: string, subject: string, text: string) {
    const { message } = await this.composer.sendMail({ from: this.config.from, to, subject, text });
    const token = await this.authorization.get();
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw: message.toString('base64url') }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (response.status === 401) this.authorization.invalidate(token);
    // A lost response may follow a successful send. Leave retry decisions to the caller.
    if (!response.ok) throw new Error('Gmail rejected the send request');
    const result: { id?: string } = await response.json();
    if (typeof result.id !== 'string' || !result.id) throw new Error('Gmail response is missing a message ID');
  }
}
