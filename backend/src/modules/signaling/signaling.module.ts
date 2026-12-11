import { Module } from '@nestjs/common';

import { RoomModule } from '../rooms/room.module';
import { LiveKitRelay } from './livekit-relay';
import { SignalingGateway } from './signaling.gateway';

@Module({ imports: [RoomModule], providers: [SignalingGateway, LiveKitRelay], exports: [LiveKitRelay] })
export class SignalingModule {}
