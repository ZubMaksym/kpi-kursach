import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

import { Audit } from '../../audit/audit.service';
import { statusOf, errorDetails } from '../errors/http-errors';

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
