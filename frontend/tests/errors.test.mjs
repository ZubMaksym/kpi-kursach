import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorMessage, localizeError, UiError } from '../src/lib/errors.ts';

test('uses stable error codes without displaying server diagnostics', () => {
  const invalidPassword = new UiError('INVALID_PASSWORD', 'bcrypt accepts at most 72 UTF-8 bytes.');
  assert.match(errorMessage(invalidPassword), /парол/i);
  assert.doesNotMatch(errorMessage(invalidPassword), /bcrypt|72|байт|UTF-?8/iu);
  const fallback = 'Спробуйте ще раз.';
  assert.equal(errorMessage(new UiError('UNKNOWN_ERROR', 'Private details'), fallback), fallback);
  assert.equal(errorMessage(new Error('Private details'), fallback), fallback);
  assert.equal(localizeError('constructor'), undefined);
});
