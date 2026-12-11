import { IsString, MaxLength } from 'class-validator';

import { VerificationInput } from './verification.dto';

export class ResetInput extends VerificationInput {
  @IsString()
  @MaxLength(72)
  password!: string;
}
