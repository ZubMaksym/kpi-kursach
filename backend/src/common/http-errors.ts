import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { Audit } from './audit';

export function errorMessage(error: unknown): string {
  if (!(error instanceof HttpException)) return 'Сервер не зміг виконати запит.';
  if (error.getStatus() === 429) return 'Забагато запитів. Спробуйте пізніше.';
  if (error.getStatus() === 413) return 'Файл або тіло запиту перевищує допустимий розмір.';
  if (error.getStatus() === 400 && /^(Unexpected field|Too many |Field name too long|Multipart:)/.test(error.message)) {
    return 'Некоректне завантаження файлу. Використайте поле file.';
  }
  if (error.getStatus() === 404 && error.message.startsWith('Cannot ')) {
    return 'Запитаний ресурс не знайдено.';
  }
  return error.message;
}

@Catch()
export class HttpErrors implements ExceptionFilter {
  constructor(private readonly audit: Audit) {}

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const fromParser = error as { type?: string };
    const status = error instanceof HttpException ? error.getStatus()
      : fromParser?.type === 'entity.parse.failed' ? 400
      : fromParser?.type === 'entity.too.large' ? 413 : 500;
    if (status >= 500) this.audit.write('http.request_failed', status);
    const message = !(error instanceof HttpException) && status === 400
      ? 'Некоректний JSON.'
      : !(error instanceof HttpException) && status === 413
        ? 'Тіло запиту перевищує допустимий розмір.'
        : errorMessage(error);
    response.status(status).json({ message });
  }
}
