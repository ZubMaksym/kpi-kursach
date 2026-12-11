import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { checkPassword } from '../src/iam/password-policy';
import { normalizeAvatar } from '../src/modules/users/avatar';

test('Валідація парольної фрази враховує байти bcrypt', () => {
  assert.doesNotThrow(() => checkPassword('Пароль123!'));
  assert.throws(() => checkPassword('абвгдежз'), /at least eight characters/);
  assert.throws(() => checkPassword('verylong1' + 'ї'.repeat(32)), /72 UTF-8 bytes/);
  assert.throws(() => checkPassword('Password1\0'), /at least eight characters/);
});

test('Аватар декодується, обмежується за розміром і нормалізується у WebP без метаданих', async () => {
  const valid = await sharp({
    create: { width: 640, height: 320, channels: 3, background: 'red' },
  }).png().toBuffer();
  const result = await normalizeAvatar(valid);
  const meta = await sharp(result).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 256);
  assert.equal(meta.exif, undefined);

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  await assert.rejects(normalizeAvatar(svg), /valid PNG, JPEG, or WebP/);
  await assert.rejects(normalizeAvatar(valid.subarray(0, 40)), /valid PNG, JPEG, or WebP/);
});
