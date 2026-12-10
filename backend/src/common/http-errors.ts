import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { Audit } from './audit';

export function apiError(status: number, code: string, message: string) {
  return new HttpException({ code, message }, status);
}

const fallback: Partial<Record<number, [string, string]>> = {
  400: ['INVALID_REQUEST', 'The request is invalid.'],
  401: ['UNAUTHORIZED', 'Authentication is required.'],
  403: ['FORBIDDEN', 'Access is forbidden.'],
  404: ['NOT_FOUND', 'The requested resource was not found.'],
  405: ['METHOD_NOT_ALLOWED', 'The requested method is not available.'],
  409: ['CONFLICT', 'The request conflicts with the current state.'],
  410: ['GONE', 'The requested resource is no longer available.'],
  413: ['PAYLOAD_TOO_LARGE', 'The file or request body is too large.'],
  429: ['RATE_LIMITED', 'Too many requests. Try again later.'],
  502: ['UPSTREAM_UNAVAILABLE', 'The upstream service is unavailable.'],
  503: ['SERVICE_UNAVAILABLE', 'The service is unavailable.'],
};

export function errorDetails(error: unknown) {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'object' && 'code' in body && typeof body.code === 'string' &&
        'message' in body && typeof body.message === 'string') {
      return { code: body.code, message: body.message };
    }
    if (error.getStatus() === 400 && /^(Unexpected field|Too many |Field name too long|Multipart:)/.test(error.message)) {
      return { code: 'INVALID_FILE_UPLOAD', message: 'Upload a single file using the file field.' };
    }
  }
  const status = statusOf(error);
  if (status === 400 && !(error instanceof HttpException)) return { code: 'INVALID_JSON', message: 'Malformed JSON.' };
  const [code, message] = fallback[status] ?? ['INTERNAL_ERROR', 'The server could not complete the request.'];
  return { code, message };
}

function statusOf(error: unknown) {
  if (error instanceof HttpException) return error.getStatus();
  const parserError = error as { type?: string } | null;
  return parserError?.type === 'entity.parse.failed' ? 400 : parserError?.type === 'entity.too.large' ? 413 : 500;
}

@Catch()
export class HttpErrors implements ExceptionFilter {
  constructor(private readonly audit: Audit) {}

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = statusOf(error);
    if (status >= 500) this.audit.write('http.request_failed', status);
    response.status(status).json(errorDetails(error));
  }
}
