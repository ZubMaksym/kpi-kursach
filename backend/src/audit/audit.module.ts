import { Global, Module } from '@nestjs/common';

import { PrismaModule } from '../database/prisma.module';
import { Audit } from './audit.service';

@Global()
@Module({ imports: [PrismaModule], providers: [Audit], exports: [Audit] })
export class AuditModule {}
