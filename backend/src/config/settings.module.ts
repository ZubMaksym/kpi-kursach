import { Global, Module } from '@nestjs/common';

import { Settings } from './settings';

@Global()
@Module({ providers: [Settings], exports: [Settings] })
export class SettingsModule {}
