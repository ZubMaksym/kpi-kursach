import 'dotenv/config';
import 'reflect-metadata';
import { BadRequestException, type INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import { AppModule } from './app.module';
import { Audit } from './common/audit';
import { HttpErrors } from './common/http-errors';
import { Settings } from './common/settings';
import { LiveKitRelay } from './signaling/livekit-relay';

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
      response.status(403).json({ message: 'Заборонене джерело запиту.' });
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
    exceptionFactory: (errors) => new BadRequestException(errors.some(item => item.property === 'email')
      ? 'Введіть коректну електронну адресу.'
      : 'Введіть коректні дані та перевірте формат запиту.'),
  }));
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, abortOnError: false });
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(app.get(Settings).port, '0.0.0.0');
  console.log('Бекенд готовий приймати запити.');
}

if (require.main === module) {
  void bootstrap().catch(() => {
    console.error('Бекенд не запустився. Перевірте конфігурацію і підключення до бази даних.');
    process.exit(1);
  });
}
