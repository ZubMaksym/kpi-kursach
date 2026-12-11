export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export class GoogleAccessToken {
  private token?: { value: string; expiresAt: number };
  private refresh?: Promise<string>;

  constructor(private readonly config: GoogleOAuthConfig) {}

  get(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return Promise.resolve(this.token.value);
    this.refresh ??= this.refreshAccessToken().finally(() => { this.refresh = undefined; });
    return this.refresh;
  }

  invalidate(value: string) {
    if (this.token?.value === value) this.token = undefined;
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
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Google authorization failed');
    }

    const { access_token, expires_in }: { access_token?: string; expires_in?: number } = await response.json();
    if (typeof access_token !== 'string' || !access_token || typeof expires_in !== 'number' ||
        !Number.isFinite(expires_in) || expires_in <= 0) {
      throw new Error('Invalid Google authorization response');
    }

    this.token = { value: access_token, expiresAt: Date.now() + Math.max(0, expires_in - 30) * 1000 };

    return access_token;
  }
}
