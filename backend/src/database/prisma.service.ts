import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { Settings } from '../config/settings';
import { Prisma, PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  constructor(settings: Settings) {
    super({ adapter: new PrismaPg({ connectionString: settings.databaseUrl, connectionTimeoutMillis: 5000 }) });
  }

  async onModuleInit() { await this.$connect(); }

  async onApplicationShutdown() { await this.$disconnect(); }
}

export function prismaError(error: unknown, code: string) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}
