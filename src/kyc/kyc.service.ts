import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdType, KycCheck } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { decideSelfie, reasonMessages } from './kyc-decision';
import { IdentityDto, SelfieDto } from './kyc.dto';
import { KycRegionRouter } from './region-router';
import { VerificationProviderError } from './verification.provider';

@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly router: KycRegionRouter,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  async status(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const check = await this.latestCheck(userId);
    return {
      status: user.kycStatus,
      idType: check?.idType ?? null,
      idNumberMasked: check ? `*******${check.idLast4}` : null,
      attempts: check?.attempts ?? 0,
      reason: check?.reason
        ? (reasonMessages[check.reason] ?? check.reason)
        : null,
      nextStep: nextStep(user.kycStatus, check, !!(user.country && user.phone)),
    };
  }

  // Step 1: confirm the BVN/NIN exists with the provider.
  async submitIdentity(current: AuthUser, dto: IdentityDto, ip?: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: current.id },
    });
    if (user.kycStatus === 'APPROVED')
      throw new ConflictException('You are already verified');
    if (user.kycStatus === 'REJECTED') {
      throw new ConflictException(
        'Verification was rejected. Please contact support.',
      );
    }
    if (!user.country || !user.phone) {
      throw new BadRequestException(
        'Add your country and phone number (PATCH /me/profile) first',
      );
    }

    const provider = this.router.providerFor(user.country);
    let lookup;
    try {
      lookup = await provider.lookupIdentity(dto.idType, dto.idNumber);
    } catch (err) {
      this.logger.warn(`Identity lookup failed: ${(err as Error).message}`);
      throw new BadGatewayException(
        'Verification is temporarily unavailable. Please try again.',
      );
    }

    const status = lookup.found ? 'IN_PROGRESS' : 'ACTION_REQUIRED';
    const check = await this.prisma.$transaction(async (tx) => {
      const created = await tx.kycCheck.create({
        data: {
          userId: user.id,
          provider: provider.name,
          idType: dto.idType,
          idLast4: dto.idNumber.slice(-4),
          idHash: this.hashId(dto.idType, dto.idNumber),
          status,
          reason: lookup.found ? null : 'ID_NOT_FOUND',
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { kycStatus: status },
      });
      return created;
    });

    await this.audit.log({
      action: 'kyc.identity_submitted',
      actorId: user.id,
      entityType: 'KycCheck',
      entityId: check.id,
      ip,
      metadata: { idType: dto.idType, found: lookup.found },
    });
    return this.status(user.id);
  }

  // Step 2: selfie match against the ID photo, plus a liveness check.
  async submitSelfie(current: AuthUser, dto: SelfieDto, ip?: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: current.id },
    });
    if (user.kycStatus === 'APPROVED')
      throw new ConflictException('You are already verified');

    const check = await this.latestCheck(user.id);
    if (
      !check ||
      check.reason === 'ID_NOT_FOUND' ||
      !['IN_PROGRESS', 'ACTION_REQUIRED'].includes(check.status)
    ) {
      throw new BadRequestException(
        'Submit a valid BVN or NIN first (POST /kyc/identity)',
      );
    }
    if (!this.sameId(check, dto.idNumber)) {
      throw new BadRequestException(
        'Use the same ID number you submitted in the identity step',
      );
    }

    const provider = this.router.providerFor(user.country);
    let face, liveness;
    try {
      [face, liveness] = await Promise.all([
        provider.matchSelfie(check.idType, dto.idNumber, dto.selfieImage),
        provider.checkLiveness(dto.selfieImage),
      ]);
    } catch (err) {
      if (!(err instanceof VerificationProviderError)) throw err;
      this.logger.warn(`Selfie check failed: ${err.message}`);
      throw new BadGatewayException(
        'Verification is temporarily unavailable. Your attempt was not counted.',
      );
    }

    const attempt = check.attempts + 1;
    const decision = decideSelfie(
      face,
      liveness,
      {
        minFaceMatch: this.config.get<number>('KYC_MIN_FACE_MATCH')!,
        minLiveness: this.config.get<number>('KYC_MIN_LIVENESS')!,
      },
      attempt,
    );

    await this.prisma.$transaction([
      this.prisma.kycCheck.update({
        where: { id: check.id },
        data: {
          attempts: attempt,
          status: decision.status,
          reason: decision.reason,
          faceMatchScore: face.confidence,
          livenessScore: liveness.probability,
        },
      }),
      this.prisma.user.update({
        where: { id: user.id },
        data: { kycStatus: decision.status },
      }),
    ]);

    await this.audit.log({
      action: 'kyc.selfie_submitted',
      actorId: user.id,
      entityType: 'KycCheck',
      entityId: check.id,
      ip,
      metadata: { result: decision.status, reason: decision.reason, attempt },
    });

    if (decision.status === 'APPROVED') {
      await this.notifications.notify({
        userId: user.id,
        type: 'kyc.approved',
        title: 'Identity verified',
        body: 'Your identity is verified. Your salary account is being set up and you can now activate split rules.',
        dedupeKey: `kyc-approved:${user.id}`,
      });
      // The account can be retried later with POST /salary-account, so a
      // provider hiccup here must not undo the approval.
      try {
        await this.accounts.provision(
          user.id,
          check.idType === IdType.BVN ? dto.idNumber : undefined,
        );
      } catch (err) {
        this.logger.warn(
          `KYC approved but salary account not created yet: ${(err as Error).message}`,
        );
      }
    } else {
      await this.notifications.notify({
        userId: user.id,
        type:
          decision.status === 'REJECTED'
            ? 'kyc.rejected'
            : 'kyc.action_required',
        title:
          decision.status === 'REJECTED'
            ? 'Identity verification unsuccessful'
            : 'Action needed on your verification',
        body: reasonMessages[decision.reason!] ?? 'Please try again.',
        dedupeKey: `kyc-result:${check.id}:${attempt}`,
      });
    }

    return this.status(user.id);
  }

  private latestCheck(userId: string) {
    return this.prisma.kycCheck.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private hashId(type: IdType, idNumber: string) {
    return createHmac('sha256', this.config.get<string>('ENCRYPTION_KEY')!)
      .update(`${type}:${idNumber}`)
      .digest('hex');
  }

  private sameId(check: KycCheck, idNumber: string) {
    const a = Buffer.from(check.idHash);
    const b = Buffer.from(this.hashId(check.idType, idNumber));
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

function nextStep(
  status: string,
  check: KycCheck | null,
  profileComplete: boolean,
) {
  if (!profileComplete)
    return 'Add your country and phone number (PATCH /me/profile).';
  switch (status) {
    case 'NOT_STARTED':
      return 'Submit your BVN or NIN (POST /kyc/identity).';
    case 'IN_PROGRESS':
      return 'Take a selfie to finish (POST /kyc/selfie).';
    case 'ACTION_REQUIRED':
      return check?.reason === 'ID_NOT_FOUND'
        ? 'Re-submit a valid BVN or NIN (POST /kyc/identity).'
        : 'Retake your selfie (POST /kyc/selfie).';
    case 'APPROVED':
      return null;
    case 'REJECTED':
      return 'Contact support to review your verification.';
    default:
      return null;
  }
}
