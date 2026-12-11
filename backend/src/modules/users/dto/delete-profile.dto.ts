import { IsString, Length } from 'class-validator';

export class DeleteProfileInput {
  @IsString()
  @Length(1, 72)
  password!: string;
}
