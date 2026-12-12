import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service';
import {
  AllowUnverifiedEmail,
  AuthUser,
  CurrentUser,
} from '../common/auth.decorators';
import { maskTail } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { nextExpectedSalaryDate } from './salary-date';
import { UpdateProfileDto } from './users.dto';

@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowUnverifiedEmail()
  @ApiOperation({
    summary: 'Current user, onboarding progress and what is still blocked',
  })
  async me(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: current.id },
      include: { salaryAccount: true },
    });

    const steps = {
      emailVerified: !!user.emailVerifiedAt,
      profileComplete: !!(user.country && user.phone),
      kycApproved: user.kycStatus === 'APPROVED',
      salaryAccountReady: !!user.salaryAccount,
      salaryDaySet: !!user.salaryDay,
    };

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      country: user.country,
      phone: user.phone ? maskTail(user.phone) : null,
      salaryDay: user.salaryDay,
      nextExpectedSalaryDate: user.salaryDay
        ? nextExpectedSalaryDate(user.salaryDay)
        : null,
      kycStatus: user.kycStatus,
      onboarding: steps,
      // Tells the client what the user still can't do and why.
      restrictions: steps.kycApproved
        ? []
        : [
            'Activating split rules, receiving salary and transfers are locked until identity verification is approved.',
          ],
      createdAt: user.createdAt,
    };
  }

  @Patch('profile')
  async updateProfile(
    @CurrentUser() current: AuthUser,
    @Body() dto: UpdateProfileDto,
  ) {
    await this.prisma.user.update({ where: { id: current.id }, data: dto });
    await this.audit.log({
      action: 'user.profile_updated',
      actorId: current.id,
      entityType: 'User',
      entityId: current.id,
      metadata: { fields: Object.keys(dto) },
    });
    return this.me(current);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Download a copy of your data (identity numbers are masked)',
  })
  async export(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: current.id },
      include: {
        salaryAccount: true,
        wallets: true,
        beneficiaries: {
          select: {
            id: true,
            name: true,
            category: true,
            bankName: true,
            accountNumberLast4: true,
            accountName: true,
            createdAt: true,
          },
        },
        rules: true,
        kycChecks: {
          select: {
            idType: true,
            idLast4: true,
            status: true,
            createdAt: true,
          },
        },
        salaryPayments: true,
        executions: { include: { allocations: true } },
        transfers: true,
        notifications: true,
      },
    });
    const { passwordHash: _omit, ...rest } = user;
    await this.audit.log({ action: 'user.data_exported', actorId: current.id });
    return rest;
  }
}
