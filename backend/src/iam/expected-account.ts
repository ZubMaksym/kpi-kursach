import type { Request } from 'express';

import { apiError } from '../common/errors/http-errors';
import type { AccountIdentity } from './session.service';

export function assertExpectedAccount(request: Request, account: AccountIdentity | null) {
  const expected = request.headers['x-expected-user-id'];
  if (expected !== undefined && expected !== (account?.user.id ?? 'guest')) {
    throw apiError(409, 'ACCOUNT_CHANGED', 'The account has changed. Refresh the page and review your information.');
  }
}
