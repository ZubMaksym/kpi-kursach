import { apiError } from '../common/errors/http-errors';

export function checkPassword(password: string) {
  if ([...password].length < 8 || Buffer.byteLength(password, 'utf8') > 72
    || !/\p{L}/u.test(password) || !/\p{Nd}/u.test(password) || password.includes('\0')) {
    throw apiError(400, 'INVALID_PASSWORD', 'Use at least eight characters, including a letter and a digit, and at most 72 UTF-8 bytes.');
  }
}
