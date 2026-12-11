import { Module } from '@nestjs/common';

import { Mail } from './mail.service';

@Module({ providers: [Mail], exports: [Mail] })
export class MailModule {}
