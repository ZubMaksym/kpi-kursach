import { IsBoolean, IsIn, IsISO8601, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { EmailInput, Trim } from '../common/input';
import type { RoomKind } from '../generated/prisma/client';

export class CreateRoomInput {
  @Trim()
  @IsString()
  @Length(1, 120)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  title!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['meeting', 'interview'])
  kind?: RoomKind;

  @ValidateIf((_, value) => value !== undefined)
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  startsAt?: string;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  endsAt?: string | null;

  @IsBoolean()
  allowGuests!: boolean;

  @IsBoolean()
  generatePassword!: boolean;
}

export class InviteInput extends EmailInput {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(72)
  password?: string;
}

export class JoinInput {
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @Length(1, 60)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(72)
  password?: string;
}
