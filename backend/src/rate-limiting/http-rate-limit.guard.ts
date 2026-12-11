import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

@Injectable()
export class HttpRateLimit extends ThrottlerGuard {
  override canActivate(context: Parameters<ThrottlerGuard['canActivate']>[0]) {
    return context.getType() === 'http' ? super.canActivate(context) : Promise.resolve(true);
  }
}
