import { IsBoolean, IsIn, IsISO8601, IsString, Length, Matches, ValidateIf } from 'class-validator';

import { Trim } from '../../../common/decorators/trim.decorator';
import type { RoomKind } from '../../../generated/prisma/client';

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
