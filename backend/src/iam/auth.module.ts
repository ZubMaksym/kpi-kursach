import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { Settings } from '../config/settings';
import { MailModule } from '../integrations/mail/mail.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AccountGuard } from './guards/account.guard';
import { SessionService } from './session.service';

@Module({
  imports: [MailModule, JwtModule.registerAsync({
    inject: [Settings],
    useFactory: (settings: Settings) => ({
      secret: settings.jwtSecret, signOptions: { algorithm: 'HS256' },
    }),
  })],
  controllers: [AuthController],
  providers: [AuthService, AccountGuard, SessionService],
  exports: [AccountGuard, SessionService, JwtModule],
})
export class AuthModule {}
