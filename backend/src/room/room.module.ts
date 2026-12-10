import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersonalCalendarModule } from '../calendar/personal-calendar.module';
import { MailModule } from '../common/mail';
import { AttendanceService } from './attendance.service';
import { CalendarService } from './calendar.service';
import { ChatService } from './chat.service';
import { LiveKitService } from './livekit.service';
import { RoomAccess } from './room-access';
import { FileAccessGuard, RoomController } from './room.controller';
import { RoomService } from './room.service';

@Module({
  imports: [AuthModule, MailModule, PersonalCalendarModule],
  controllers: [RoomController],
  providers: [RoomService, FileAccessGuard, RoomAccess, ChatService, LiveKitService, CalendarService, AttendanceService],
  exports: [RoomService, RoomAccess, ChatService, LiveKitService, AttendanceService],
})
export class RoomModule {}
