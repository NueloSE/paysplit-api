import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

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

// @IdempotencyKey() gives the handler a validated key. It's a custom decorator
// rather than @Headers() so Swagger only shows the @ApiHeader documentation
// once instead of adding a second, auto-detected header field.
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string =>
    requireIdempotencyKey(
      ctx.switchToHttp().getRequest<Request>().get('idempotency-key'),
    ),
);
