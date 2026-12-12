import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from './auth.decorators';

// Backend check for anything that moves money. The client can't skip it.
export function assertKycApproved(user: Pick<AuthUser, 'kycStatus'>) {
  if (user.kycStatus !== 'APPROVED') {
    throw new ForbiddenException({
      code: 'KYC_REQUIRED',
      message: 'Complete identity verification before doing this.',
    });
  }
}
