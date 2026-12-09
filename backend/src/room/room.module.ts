import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../common/mail';
import { CalendarService } from './calendar.service';
import { ChatService } from './chat.service';
import { LiveKitService } from './livekit.service';
import { RoomAccess } from './room-access';
import { FileAccessGuard, RoomController } from './room.controller';
import { RoomService } from './room.service';

@Module({
  imports: [AuthModule, MailModule],
  controllers: [RoomController],
  providers: [RoomService, FileAccessGuard, RoomAccess, ChatService, LiveKitService, CalendarService],
  exports: [RoomService, RoomAccess, ChatService, LiveKitService],
})
export class RoomModule {}
