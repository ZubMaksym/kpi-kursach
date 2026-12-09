import { IsString, Length, Matches, MaxLength } from 'class-validator';
import { EmailInput, Trim } from '../common/input';

export class LoginInput extends EmailInput {
  @IsString()
  @Length(1, 72)
  password!: string;
}

export class RegisterInput extends LoginInput {
  @Trim()
  @IsString()
  @Length(1, 80)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  name!: string;
}

export class ResetInput {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;

  @IsString()
  @MaxLength(72)
  password!: string;
}

export class DeleteProfileInput {
  @IsString()
  @Length(1, 72)
  password!: string;
}
