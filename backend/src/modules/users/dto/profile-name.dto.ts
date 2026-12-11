import { IsString, Length, Matches } from 'class-validator';

import { Trim } from '../../../common/decorators/trim.decorator';

export class ProfileNameInput {
  @Trim()
  @IsString()
  @Length(1, 80)
  @Matches(/^[^\x00-\x1f\x7f]+$/)
  name!: string;
}
