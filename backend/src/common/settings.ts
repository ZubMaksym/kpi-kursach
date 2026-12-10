import { Global, Injectable, Module } from '@nestjs/common';

@Injectable()
export class Settings {
  readonly databaseUrl = required('DATABASE_URL');
  readonly jwtSecret = required('JWT_SECRET', 32);
  readonly authRedisUrl = process.env.AUTH_REDIS_URL;
  readonly appUrl = new URL(required('APP_URL'));
  readonly livekitUrl = new URL(required('LIVEKIT_URL'));
  readonly livekitPublicUrl = new URL(required('LIVEKIT_PUBLIC_URL'));
  readonly livekitKey = required('LIVEKIT_API_KEY');
  readonly livekitSecret = required('LIVEKIT_API_SECRET');
  readonly port = Number(process.env.PORT || 3001);
  readonly trustProxy = Number(process.env.TRUST_PROXY_HOPS || 0);
  readonly logDir = process.env.LOG_DIR || 'logs';

  constructor() {
    if (!['http:', 'https:'].includes(this.appUrl.protocol)
      || !['http:', 'https:'].includes(this.livekitUrl.protocol)
      || !['ws:', 'wss:'].includes(this.livekitPublicUrl.protocol)
      || this.livekitPublicUrl.pathname.replace(/\/$/, '') !== '/livekit'
      || this.livekitPublicUrl.host !== this.appUrl.host
      || (this.appUrl.protocol === 'https:' && this.livekitPublicUrl.protocol !== 'wss:')) {
      throw new Error('Invalid application or LiveKit URL configuration.');
    }
  }

  allowsOrigin(origin?: string) {
    return origin === undefined || origin === this.appUrl.origin;
  }
}

function required(name: string, minimum = 1): string {
  const value = process.env[name];
  if (!value || value.length < minimum) {
    throw new Error(`Set a valid value for ${name}.`);
  }
  return value;
}

@Global()
@Module({ providers: [Settings], exports: [Settings] })
export class SettingsModule {}
