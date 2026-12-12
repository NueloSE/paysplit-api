import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TokenType, User } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { hashToken, randomToken } from '../common/crypto';
import { EMAIL_PROVIDER, EmailProvider } from '../email/email.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ResetPasswordDto, SignupDto } from './auth.dto';

const HOUR = 60 * 60 * 1000;
const TOKEN_TTL: Record<TokenType, number> = {
  EMAIL_VERIFY: 24 * HOUR,
  PASSWORD_RESET: 1 * HOUR,
  REFRESH: 30 * 24 * HOUR,
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  async signup(dto: SignupDto, ip?: string) {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    const email = dto.email.trim().toLowerCase();

    // Same response whether or not the email exists, so the endpoint can't be
    // used to find out who has an account.
    const genericReply = {
      message: 'Check your email for a verification link.',
    };

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      if (!existing.emailVerifiedAt) await this.sendVerificationEmail(existing);
      return genericReply;
    }

    const user = await this.prisma.user.create({
      data: {
        email,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        passwordHash: await argon2.hash(dto.password),
      },
    });
    await this.audit.log({
      action: 'auth.signup',
      actorId: user.id,
      entityType: 'User',
      entityId: user.id,
      ip,
    });
    await this.sendVerificationEmail(user);
    return genericReply;
  }

  async verifyEmail(token: string) {
    const record = await this.useToken(token, 'EMAIL_VERIFY');
    const user = await this.prisma.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: new Date() },
    });
    await this.audit.log({
      action: 'auth.email_verified',
      actorId: user.id,
      entityType: 'User',
      entityId: user.id,
    });
    await this.notifications.notify({
      userId: user.id,
      type: 'account.welcome',
      title: 'Welcome to PaySplit',
      body: 'Your email is verified. Next, complete identity verification to get your salary account.',
      dedupeKey: `welcome:${user.id}`,
    });
    return { message: 'Email verified. You can now log in.' };
  }

  async resendVerification(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (user && !user.emailVerifiedAt) await this.sendVerificationEmail(user);
    return {
      message:
        'If the account exists and is unverified, a new link has been sent.',
    };
  }

  async login(
    emailInput: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ) {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    // Verify against a dummy hash when the user doesn't exist so the response
    // time doesn't reveal whether the email is registered.
    const ok = user
      ? await argon2.verify(user.passwordHash, password)
      : await argon2.verify(await dummyHash, password).then(() => false);

    if (!user || !ok) {
      await this.audit.log({
        action: 'auth.login_failed',
        actorId: user?.id,
        ip,
        metadata: { email },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.audit.log({
      action: 'auth.login',
      actorId: user.id,
      ip,
      metadata: { userAgent },
    });
    await this.notifications.notify({
      userId: user.id,
      type: 'security.new_login',
      title: 'New sign-in to your account',
      body: `We noticed a new sign-in to your PaySplit account${ip ? ` from IP ${ip}` : ''}. If this wasn't you, reset your password now.`,
      dedupeKey: `login:${user.id}:${Date.now()}`,
    });

    return this.issueTokens(user);
  }

  // Refresh tokens rotate: each one can be used once. If an old one is used
  // again, someone may have stolen it, so we sign the user out everywhere.
  async refresh(refreshToken: string) {
    const record = await this.prisma.authToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });
    if (!record || record.type !== 'REFRESH')
      throw new UnauthorizedException('Invalid refresh token');

    if (record.usedAt) {
      await this.revokeAllRefreshTokens(record.userId);
      await this.audit.log({
        action: 'auth.refresh_reuse_detected',
        actorId: record.userId,
      });
      throw new UnauthorizedException(
        'Refresh token already used. Please log in again.',
      );
    }
    if (record.expiresAt < new Date())
      throw new UnauthorizedException('Refresh token expired');

    await this.prisma.authToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });
    return this.issueTokens(record.user);
  }

  async logout(refreshToken: string) {
    await this.prisma.authToken.updateMany({
      where: {
        tokenHash: hashToken(refreshToken),
        type: 'REFRESH',
        usedAt: null,
      },
      data: { usedAt: new Date() },
    });
    return { message: 'Logged out' };
  }

  async forgotPassword(email: string, ip?: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (user) {
      const token = await this.createToken(user.id, 'PASSWORD_RESET');
      const link = `${this.config.get('APP_URL')}/api/v1/auth/reset-password?token=${token}`;
      await this.email
        .send({
          to: user.email,
          subject: 'Reset your PaySplit password',
          text: `Hi ${user.firstName},\n\nReset your password here (valid for 1 hour): ${link}\n\nIf you didn't ask for this, ignore this email.`,
          html: `<p>Hi ${user.firstName},</p><p><a href="${link}">Reset your password</a> (valid for 1 hour).</p><p>If you didn't ask for this, ignore this email.</p>`,
          idempotencyKey: `reset:${hashToken(token)}`,
        })
        .catch((err: Error) =>
          this.logger.warn(
            `Reset email to user ${user.id} not sent: ${err.message}`,
          ),
        );
      await this.audit.log({
        action: 'auth.password_reset_requested',
        actorId: user.id,
        ip,
      });
    }
    return { message: 'If the account exists, a reset link has been sent.' };
  }

  async resetPassword(dto: ResetPasswordDto, ip?: string) {
    if (dto.password !== dto.confirmPassword)
      throw new BadRequestException('Passwords do not match');

    const record = await this.useToken(dto.token, 'PASSWORD_RESET');
    await this.prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await argon2.hash(dto.password) },
    });
    await this.revokeAllRefreshTokens(record.userId);
    await this.audit.log({
      action: 'auth.password_reset',
      actorId: record.userId,
      ip,
    });
    return { message: 'Password updated. Please log in again.' };
  }

  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (!(await argon2.verify(user.passwordHash, current))) {
      throw new BadRequestException('Current password is incorrect');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await argon2.hash(next) },
    });
    await this.revokeAllRefreshTokens(userId);
    await this.audit.log({ action: 'auth.password_changed', actorId: userId });
    return {
      message: 'Password changed. Please log in again on your other devices.',
    };
  }

  // ---------- helpers ----------

  private async issueTokens(user: User) {
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      role: user.role,
    });
    const refreshToken = await this.createToken(user.id, 'REFRESH');
    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: 900 };
  }

  private async createToken(userId: string, type: TokenType) {
    const token = randomToken();
    await this.prisma.authToken.create({
      data: {
        userId,
        type,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + TOKEN_TTL[type]),
      },
    });
    return token;
  }

  // Marks a one-time token as used. Fails if it's unknown, expired or already used.
  private async useToken(token: string, type: TokenType) {
    const record = await this.prisma.authToken.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (
      !record ||
      record.type !== type ||
      record.usedAt ||
      record.expiresAt < new Date()
    ) {
      throw new BadRequestException('This link is invalid or has expired');
    }
    // updateMany with usedAt: null makes this safe if two requests race.
    const { count } = await this.prisma.authToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 0)
      throw new BadRequestException('This link is invalid or has expired');
    return record;
  }

  private revokeAllRefreshTokens(userId: string) {
    return this.prisma.authToken.updateMany({
      where: { userId, type: 'REFRESH', usedAt: null },
      data: { usedAt: new Date() },
    });
  }

  // If the email provider is down we still create the account; the user can
  // ask for a new link with POST /auth/resend-verification.
  private async sendVerificationEmail(user: User) {
    try {
      await this.trySendVerificationEmail(user);
    } catch (err) {
      this.logger.warn(
        `Verification email to user ${user.id} not sent: ${(err as Error).message}`,
      );
    }
  }

  private async trySendVerificationEmail(user: User) {
    const token = await this.createToken(user.id, 'EMAIL_VERIFY');
    const link = `${this.config.get('APP_URL')}/api/v1/auth/verify-email?token=${token}`;
    await this.email.send({
      to: user.email,
      subject: 'Verify your PaySplit email',
      text: `Hi ${user.firstName},\n\nVerify your email here (valid for 24 hours): ${link}\n\nToken: ${token}`,
      html: `<p>Hi ${user.firstName},</p><p><a href="${link}">Verify your email</a> (valid for 24 hours).</p><p>Or use this token: <code>${token}</code></p>`,
      idempotencyKey: `verify:${hashToken(token)}`,
    });
  }
}

// Hash of a random string, used only to keep login timing the same for unknown emails.
const dummyHash = argon2.hash(randomToken());
