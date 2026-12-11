import { IsString, MaxLength, ValidateIf } from 'class-validator';

import { EmailInput } from '../../../common/dto/email.dto';

export class InviteInput extends EmailInput {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(72)
  password?: string;
}
