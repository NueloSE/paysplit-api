import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Beneficiary } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { encrypt, maskTail } from '../common/crypto';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
  ProviderError,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBeneficiaryDto,
  UpdateBeneficiaryDto,
} from './beneficiaries.dto';

@Injectable()
export class BeneficiariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  listBanks() {
    return this.payments.listBanks();
  }

  // Looks up the account holder's name so the user can confirm it before saving.
  async resolve(bankCode: string, accountNumber: string) {
    const bank = await this.findBank(bankCode);
    try {
      const { accountName } = await this.payments.resolveAccount(
        bankCode,
        accountNumber,
      );
      return {
        bankCode,
        bankName: bank.name,
        accountNumberMasked: maskTail(accountNumber),
        accountName,
      };
    } catch (err) {
      if (err instanceof ProviderError && !err.retryable) {
        throw new BadRequestException(
          'We could not verify this account. Check the bank and account number.',
        );
      }
      throw new BadGatewayException(
        'Account lookup is temporarily unavailable. Please try again.',
      );
    }
  }

  async create(userId: string, dto: CreateBeneficiaryDto) {
    // Always resolve on the server; never trust an account name sent by the client.
    const resolved = await this.resolve(dto.bankCode, dto.accountNumber);
    const beneficiary = await this.prisma.beneficiary.create({
      data: {
        userId,
        name: dto.name.trim(),
        category: dto.category,
        bankCode: dto.bankCode,
        bankName: resolved.bankName,
        accountNumberEncrypted: encrypt(
          dto.accountNumber,
          this.config.get('ENCRYPTION_KEY')!,
        ),
        accountNumberLast4: dto.accountNumber.slice(-4),
        accountName: resolved.accountName,
        narration: dto.narration,
      },
    });
    await this.audit.log({
      action: 'beneficiary.created',
      actorId: userId,
      entityType: 'Beneficiary',
      entityId: beneficiary.id,
    });
    return this.present(beneficiary);
  }

  async list(userId: string) {
    const rows = await this.prisma.beneficiary.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { rule: true },
    });
    return rows.map((b) => ({ ...this.present(b), rule: b.rule }));
  }

  async detail(userId: string, id: string) {
    const b = await this.findOwned(userId, id);
    const [rule, transfers] = await Promise.all([
      this.prisma.splitRule.findUnique({ where: { beneficiaryId: id } }),
      this.prisma.transfer.findMany({
        where: { beneficiaryId: id, userId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    return {
      ...this.present(b),
      rule,
      recentTransfers: transfers.map((t) => ({
        id: t.id,
        reference: t.reference,
        amountKobo: t.amountKobo,
        status: t.status,
        reason: t.reason,
        createdAt: t.createdAt,
        completedAt: t.completedAt,
      })),
    };
  }

  async update(userId: string, id: string, dto: UpdateBeneficiaryDto) {
    const current = await this.findOwned(userId, id);
    const data: Partial<Beneficiary> = {
      name: dto.name?.trim(),
      category: dto.category,
      narration: dto.narration,
    };

    // Changing where money goes is sensitive: re-check the account with the bank.
    if (dto.bankCode || dto.accountNumber) {
      if (!dto.bankCode || !dto.accountNumber) {
        throw new BadRequestException(
          'Send both bankCode and accountNumber to change bank details',
        );
      }
      await this.assertNoPendingTransfers(id);
      const resolved = await this.resolve(dto.bankCode, dto.accountNumber);
      Object.assign(data, {
        bankCode: dto.bankCode,
        bankName: resolved.bankName,
        accountNumberEncrypted: encrypt(
          dto.accountNumber,
          this.config.get('ENCRYPTION_KEY')!,
        ),
        accountNumberLast4: dto.accountNumber.slice(-4),
        accountName: resolved.accountName,
      });
    }

    const updated = await this.prisma.beneficiary.update({
      where: { id: current.id },
      data,
    });
    await this.audit.log({
      action: 'beneficiary.updated',
      actorId: userId,
      entityType: 'Beneficiary',
      entityId: id,
      metadata: { bankDetailsChanged: !!dto.accountNumber },
    });
    return this.present(updated);
  }

  // Past transfers stay in history; the rule is removed so money isn't sent here again.
  async remove(userId: string, id: string) {
    await this.findOwned(userId, id);
    await this.assertNoPendingTransfers(id);
    await this.prisma.$transaction([
      this.prisma.splitRule.deleteMany({ where: { beneficiaryId: id } }),
      this.prisma.beneficiary.update({
        where: { id },
        data: { deletedAt: new Date() },
      }),
    ]);
    await this.audit.log({
      action: 'beneficiary.deleted',
      actorId: userId,
      entityType: 'Beneficiary',
      entityId: id,
    });
  }

  private async assertNoPendingTransfers(beneficiaryId: string) {
    const pending = await this.prisma.transfer.count({
      where: { beneficiaryId, status: { in: ['PENDING', 'RETRYING'] } },
    });
    if (pending > 0) {
      throw new ConflictException(
        'This beneficiary has a transfer in progress. Try again once it completes.',
      );
    }
  }

  private async findBank(bankCode: string) {
    const banks = await this.payments.listBanks();
    const bank = banks.find((b) => b.code === bankCode);
    if (!bank)
      throw new BadRequestException(
        'Unknown bank code. Use a code from GET /banks.',
      );
    return bank;
  }

  private async findOwned(userId: string, id: string) {
    const b = await this.prisma.beneficiary.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!b) throw new NotFoundException('Beneficiary not found');
    return b;
  }

  private present(b: Beneficiary) {
    return {
      id: b.id,
      name: b.name,
      category: b.category,
      bankCode: b.bankCode,
      bankName: b.bankName,
      accountNumberMasked: `******${b.accountNumberLast4}`,
      accountName: b.accountName,
      narration: b.narration,
      createdAt: b.createdAt,
    };
  }
}
