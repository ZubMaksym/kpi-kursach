import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { AuditModule } from './audit/audit.module';
import { TransportEventsModule } from './common/events/transport-events.module';
import { SettingsModule } from './config/settings.module';
import { PrismaModule } from './database/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './iam/auth.module';
import { RoomModule } from './modules/rooms/room.module';
import { SignalingModule } from './modules/signaling/signaling.module';
import { UserModule } from './modules/users/user.module';
import { HttpRateLimit } from './rate-limiting/http-rate-limit.guard';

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
