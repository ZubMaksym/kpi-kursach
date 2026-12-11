import 'dotenv/config';
import 'reflect-metadata';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';

import { AppModule } from './app.module';
import { Audit } from './audit/audit.service';
import { apiError } from './common/errors/http-errors';
import { HttpErrors } from './common/filters/http-errors.filter';
import { Settings } from './config/settings';
import { LiveKitRelay } from './modules/signaling/livekit-relay';

const validationDiagnostics: Record<string, [string, string]> = {
  email: ['INVALID_EMAIL', 'Enter a valid email address.'],
  name: ['INVALID_NAME', 'Enter a valid name.'],
  title: ['INVALID_TITLE', 'Enter a valid meeting title.'],
  startsAt: ['INVALID_ROOM_TIME', 'The scheduled start must be a valid ISO date and time.'],
  endsAt: ['INVALID_ROOM_TIME', 'The scheduled end must be a valid ISO date and time.'],
};

export function configureApp(app: INestApplication) {
  const settings = app.get(Settings);
  const express = app.getHttpAdapter().getInstance();

  express.disable('x-powered-by');
  express.set('trust proxy', settings.trustProxy);

  app.setGlobalPrefix('api');

  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)
      && (!settings.allowsOrigin(request.headers.origin) || request.headers['sec-fetch-site'] === 'cross-site')) {
      response.status(403).json({ code: 'ORIGIN_FORBIDDEN', message: 'The request origin is forbidden.' });
      return;
    }

    next();
  });

  const relay = app.get(LiveKitRelay);
  app.use(relay.handleHttp);
  relay.bind(app.getHttpServer());

  app.useGlobalFilters(new HttpErrors(app.get(Audit)));
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => {
      const [code, message] = validationDiagnostics[errors.find(item => Object.hasOwn(validationDiagnostics, item.property))?.property ?? '']
        ?? ['VALIDATION_FAILED', 'The request does not match the expected format.'];
      return apiError(400, code, message);
    },
  }));
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  app.enableShutdownHooks();

  await app.listen(app.get(Settings).port, '::');
  console.log('Backend is ready to accept requests.');
}

if (require.main === module) {
  void bootstrap().catch(() => {
    console.error('Backend startup failed. Check its configuration and database connection.');
    process.exit(1);
  });
}
