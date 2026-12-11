import { SetMetadata } from '@nestjs/common';

export const expectedAccountCheck = Symbol('expectedAccountCheck');

export const CheckExpectedAccount = () => SetMetadata(expectedAccountCheck, true);
