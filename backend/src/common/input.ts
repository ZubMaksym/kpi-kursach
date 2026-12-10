import { apiError } from './http-errors';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

export const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const codePattern = /^[a-f\d]{16}$/;

export const Trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() : value);

export class EmailInput {
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class ProfileNameInput {
  @Trim()
  @IsString()
  @Length(1, 80)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  name!: string;
}

export function checkPassword(password: string) {
  if ([...password].length < 8 || Buffer.byteLength(password, 'utf8') > 72
    || !/\p{L}/u.test(password) || !/\p{Nd}/u.test(password) || password.includes('\0')) {
    throw apiError(400, 'INVALID_PASSWORD', 'Use at least eight characters, including a letter and a digit, and at most 72 UTF-8 bytes.');
  }
}
