import { apiError } from './common/http-errors';
import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './common/audit';
import { PrismaModule, PrismaService } from './common/prisma';
import { SettingsModule } from './common/settings';
import { TransportEventsModule } from './common/transport-events';
import { RoomModule } from './room/room.module';
import { SignalingModule } from './signaling/signaling.module';
import { UserModule } from './user/user.module';

@Controller('health')
@SkipThrottle()
class HealthController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  async health() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { ok: true };
    } catch {
      throw apiError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.');
    }
  }
}

@Injectable()
class HttpRateLimit extends ThrottlerGuard {
  override canActivate(context: Parameters<ThrottlerGuard['canActivate']>[0]) {
    return context.getType() === 'http' ? super.canActivate(context) : Promise.resolve(true);
  }
}

@Module({
  imports: [
    SettingsModule, AuditModule, PrismaModule, TransportEventsModule,
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 180 }]),
    AuthModule, UserModule, RoomModule, SignalingModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: HttpRateLimit }],
})
export class AppModule {}
