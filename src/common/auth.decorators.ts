import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { KycStatus, Role } from '@prisma/client';

export type AuthUser = {
  id: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  kycStatus: KycStatus;
};

export const IS_PUBLIC = 'isPublic';
export const ALLOW_UNVERIFIED = 'allowUnverified';
export const ROLES = 'roles';

// No login needed (signup, login, webhooks, health).
export const Public = () => SetMetadata(IS_PUBLIC, true);

// Logged in, but email not verified yet is OK (e.g. GET /me, resend verification).
export const AllowUnverifiedEmail = () => SetMetadata(ALLOW_UNVERIFIED, true);

export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest().user,
);
