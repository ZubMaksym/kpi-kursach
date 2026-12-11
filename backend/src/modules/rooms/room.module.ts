import { Module } from '@nestjs/common';

import { AuthModule } from '../../iam/auth.module';
import { MailModule } from '../../integrations/mail/mail.module';
import { PersonalCalendarModule } from '../calendar/personal-calendar.module';
import { AttendanceService } from './attendance.service';
import { CalendarService } from './calendar/calendar.service';
import { ChatService } from './chat.service';
import { FileAccessGuard } from './guards/file-access.guard';
import { LiveKitService } from './livekit.service';
import { RoomAccess } from './room-access';
import { RoomController } from './room.controller';
import { RoomService } from './room.service';

@Module({
  imports: [AuthModule, MailModule, PersonalCalendarModule],
  controllers: [RoomController],
  providers: [RoomService, FileAccessGuard, RoomAccess, ChatService, LiveKitService, CalendarService, AttendanceService],
  exports: [RoomService, RoomAccess, ChatService, LiveKitService, AttendanceService],
})
export class RoomModule {}
