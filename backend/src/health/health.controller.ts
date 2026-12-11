import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

import { apiError } from '../common/errors/http-errors';
import { PrismaService } from '../database/prisma.service';

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  async health() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { ok: true };
    } catch {
      throw apiError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.');
    }
  }
}
