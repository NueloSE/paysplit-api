import { BadRequestException } from '@nestjs/common';

// Endpoints that move money require an Idempotency-Key header so a retried
// request returns the first result instead of moving money again.
export function requireIdempotencyKey(key: string | undefined): string {
  if (!key || key.length < 8 || key.length > 100) {
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Send an Idempotency-Key header (8-100 characters).',
    });
  }
  return key;
}
