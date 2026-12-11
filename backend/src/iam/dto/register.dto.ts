import { IsString, Length, Matches } from 'class-validator';

import { Trim } from '../../common/decorators/trim.decorator';
import { LoginInput } from './login.dto';

export class RegisterInput extends LoginInput {
  @Trim()
  @IsString()
  @Length(1, 80)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  name!: string;
}
