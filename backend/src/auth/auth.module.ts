import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MailModule } from '../common/mail';
import { Settings } from '../common/settings';
import { AuthController } from './auth.controller';
import { AccountGuard } from './auth.guard';
import { AuthService } from './auth.service';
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
