import { IsString, Length } from 'class-validator';

import { EmailInput } from '../../common/dto/email.dto';

export class LoginInput extends EmailInput {
  @IsString()
  @Length(1, 72)
  password!: string;
}
