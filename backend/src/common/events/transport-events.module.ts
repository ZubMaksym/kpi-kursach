import { Global, Module } from '@nestjs/common';

import { TransportEvents } from './transport-events';

@Global()
@Module({ providers: [TransportEvents], exports: [TransportEvents] })
export class TransportEventsModule {}
