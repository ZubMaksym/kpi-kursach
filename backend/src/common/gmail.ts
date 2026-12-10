import nodemailer from 'nodemailer';

type GmailConfig = {
  from: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export class Gmail {
  private readonly composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  private token?: { value: string; expiresAt: number };
  private refresh?: Promise<string>;

  constructor(private readonly config: GmailConfig) {}

  async send(to: string, subject: string, text: string) {
    const { message } = await this.composer.sendMail({ from: this.config.from, to, subject, text });
    const token = await this.accessToken();
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw: message.toString('base64url') }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (response.status === 401 && this.token?.value === token) this.token = undefined;
    // A lost response may follow a successful send. Leave retry decisions to the caller.
    if (!response.ok) throw new Error('Gmail rejected the send request');
    const result: { id?: string } = await response.json();
    if (typeof result.id !== 'string' || !result.id) throw new Error('Gmail response is missing a message ID');
  }

  private accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return Promise.resolve(this.token.value);
    this.refresh ??= this.refreshAccessToken().finally(() => { this.refresh = undefined; });
    return this.refresh;
  }

  private async refreshAccessToken() {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: this.config.refreshToken,
      }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Gmail authorization failed');
    const { access_token, expires_in }: { access_token?: string; expires_in?: number } = await response.json();
    if (typeof access_token !== 'string' || !access_token || typeof expires_in !== 'number' ||
        !Number.isFinite(expires_in) || expires_in <= 0) {
      throw new Error('Invalid Gmail authorization response');
    }
    this.token = { value: access_token, expiresAt: Date.now() + Math.max(0, expires_in - 30) * 1000 };
    return access_token;
  }
}
