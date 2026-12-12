import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RuleStatus, SplitRule } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { assertKycApproved } from '../common/eligibility';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRuleDto, UpdateRuleDto } from './rules.dto';

type RuleWithDestination = SplitRule & {
  wallet: { id: string; name: string } | null;
  beneficiary: { id: string; name: string } | null;
};

const withDestination = {
  wallet: { select: { id: true, name: true } },
  beneficiary: { select: { id: true, name: true } },
} as const;

@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // New rules start as DRAFT so the user can review before activating.
  // Drafts are allowed before KYC; activation is not.
  async create(userId: string, dto: CreateRuleDto) {
    await this.assertDestinationOwned(
      userId,
      dto.destinationType,
      dto.destinationId,
    );
    const existing = await this.prisma.splitRule.findFirst({
      where:
        dto.destinationType === 'WALLET'
          ? { walletId: dto.destinationId }
          : { beneficiaryId: dto.destinationId },
    });
    if (existing) {
      throw new ConflictException({
        code: 'RULE_EXISTS',
        message: 'This destination already has a rule. Edit that rule instead.',
        ruleId: existing.id,
      });
    }

    const rule = await this.prisma.splitRule.create({
      data: {
        userId,
        name: dto.name.trim(),
        walletId: dto.destinationType === 'WALLET' ? dto.destinationId : null,
        beneficiaryId:
          dto.destinationType === 'BENEFICIARY' ? dto.destinationId : null,
        priority: dto.priority,
        ...allocationFields(dto.method, dto.amountKobo, dto.percentage),
      },
      include: withDestination,
    });
    await this.audit.log({
      action: 'rule.created',
      actorId: userId,
      entityType: 'SplitRule',
      entityId: rule.id,
      metadata: summary(rule),
    });
    return present(rule);
  }

  async list(userId: string, status?: RuleStatus) {
    const rules = await this.prisma.splitRule.findMany({
      where: { userId, status },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      include: withDestination,
    });
    return rules.map(present);
  }

  async detail(userId: string, id: string) {
    const rule = await this.findOwned(userId, id);
    const history = await this.prisma.allocation.findMany({
      where: { ruleId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        execution: { select: { id: true, trigger: true, createdAt: true } },
      },
    });
    return { ...present(rule), history };
  }

  async update(user: AuthUser, id: string, dto: UpdateRuleDto) {
    const rule = await this.findOwned(user.id, id);
    const method = dto.method ?? rule.method;
    const data: Prisma.SplitRuleUpdateInput = {
      name: dto.name?.trim(),
      priority: dto.priority,
    };

    if (
      dto.method ||
      dto.amountKobo !== undefined ||
      dto.percentage !== undefined
    ) {
      const amount =
        dto.amountKobo ??
        (method === rule.method && rule.amountKobo
          ? Number(rule.amountKobo)
          : undefined);
      const percent =
        dto.percentage ??
        (method === rule.method && rule.percentBps
          ? rule.percentBps / 100
          : undefined);
      Object.assign(data, allocationFields(method, amount, percent));
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.splitRule.update({
        where: { id },
        data,
        include: withDestination,
      });
      if (saved.status === 'ACTIVE') {
        assertKycApproved(user);
        await assertPercentTotal(tx, user.id);
      }
      return saved;
    });
    await this.audit.log({
      action: 'rule.updated',
      actorId: user.id,
      entityType: 'SplitRule',
      entityId: id,
      metadata: { before: summary(rule), after: summary(updated) },
    });
    return present(updated);
  }

  async activate(user: AuthUser, id: string) {
    assertKycApproved(user);
    const rule = await this.findOwned(user.id, id);
    await this.assertDestinationOwned(
      user.id,
      rule.walletId ? 'WALLET' : 'BENEFICIARY',
      (rule.walletId ?? rule.beneficiaryId)!,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.splitRule.update({
        where: { id },
        data: { status: 'ACTIVE' },
        include: withDestination,
      });
      await assertPercentTotal(tx, user.id);
      return saved;
    });
    await this.audit.log({
      action: 'rule.activated',
      actorId: user.id,
      entityType: 'SplitRule',
      entityId: id,
    });
    return present(updated);
  }

  async pause(userId: string, id: string) {
    await this.findOwned(userId, id);
    const updated = await this.prisma.splitRule.update({
      where: { id },
      data: { status: 'PAUSED' },
      include: withDestination,
    });
    await this.audit.log({
      action: 'rule.paused',
      actorId: userId,
      entityType: 'SplitRule',
      entityId: id,
    });
    return present(updated);
  }

  // Past runs keep their own copy of the rule, so deleting it loses no history.
  async remove(userId: string, id: string) {
    const rule = await this.findOwned(userId, id);
    await this.prisma.splitRule.delete({ where: { id } });
    await this.audit.log({
      action: 'rule.deleted',
      actorId: userId,
      entityType: 'SplitRule',
      entityId: id,
      metadata: summary(rule),
    });
  }

  private async findOwned(
    userId: string,
    id: string,
  ): Promise<RuleWithDestination> {
    const rule = await this.prisma.splitRule.findFirst({
      where: { id, userId },
      include: withDestination,
    });
    if (!rule) throw new NotFoundException('Rule not found');
    return rule;
  }

  private async assertDestinationOwned(
    userId: string,
    type: 'WALLET' | 'BENEFICIARY',
    id: string,
  ) {
    const found =
      type === 'WALLET'
        ? await this.prisma.wallet.findFirst({
            where: { id, userId, deletedAt: null },
          })
        : await this.prisma.beneficiary.findFirst({
            where: { id, userId, deletedAt: null },
          });
    if (!found)
      throw new NotFoundException(
        `${type === 'WALLET' ? 'Wallet' : 'Beneficiary'} not found`,
      );
  }
}

function allocationFields(
  method: 'FIXED' | 'PERCENT',
  amountKobo?: number,
  percentage?: number,
) {
  if (method === 'FIXED') {
    if (!amountKobo)
      throw new BadRequestException('amountKobo is required for a FIXED rule');
    return { method, amountKobo: BigInt(amountKobo), percentBps: null };
  }
  if (!percentage)
    throw new BadRequestException('percentage is required for a PERCENT rule');
  return { method, percentBps: Math.round(percentage * 100), amountKobo: null };
}

// Active percent rules can't add up to more than 100% of salary.
async function assertPercentTotal(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const total = await tx.splitRule.aggregate({
    where: { userId, status: 'ACTIVE', method: 'PERCENT' },
    _sum: { percentBps: true },
  });
  if ((total._sum.percentBps ?? 0) > 10000) {
    throw new BadRequestException({
      code: 'OVER_ALLOCATED',
      message:
        'Your active percentage rules would add up to more than 100% of your salary.',
    });
  }
}

function summary(rule: SplitRule) {
  return {
    method: rule.method,
    amountKobo: rule.amountKobo ? Number(rule.amountKobo) : null,
    percentage: rule.percentBps ? rule.percentBps / 100 : null,
    priority: rule.priority,
    status: rule.status,
  };
}

function present(rule: RuleWithDestination) {
  return {
    id: rule.id,
    name: rule.name,
    destinationType: rule.walletId ? 'WALLET' : 'BENEFICIARY',
    destination: rule.wallet ?? rule.beneficiary,
    method: rule.method,
    amountKobo: rule.amountKobo,
    percentage: rule.percentBps != null ? rule.percentBps / 100 : null,
    priority: rule.priority,
    status: rule.status,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  };
}
