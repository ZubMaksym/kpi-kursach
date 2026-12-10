import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersonalCalendarController } from './personal-calendar.controller';
import { PersonalCalendarService } from './personal-calendar.service';

@Module({
  imports: [AuthModule],
  controllers: [PersonalCalendarController],
  providers: [PersonalCalendarService],
  exports: [PersonalCalendarService],
})
export class PersonalCalendarModule {}
