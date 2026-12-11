import { IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';

import { Trim } from '../../../common/decorators/trim.decorator';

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
