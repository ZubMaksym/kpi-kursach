import sharp from 'sharp';

import { apiError } from '../../common/errors/http-errors';

export async function normalizeAvatar(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'error' });
    const metadata = await image.metadata();
    if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format)) throw new Error();
    return await image.rotate().resize(512, 512, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  } catch {
    throw apiError(400, 'INVALID_AVATAR', 'The avatar must be a valid PNG, JPEG, or WebP image up to 4096 by 4096 pixels.');
  }
}
