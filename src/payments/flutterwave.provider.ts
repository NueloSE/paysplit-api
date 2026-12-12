import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import {
  Bank,
  PaymentProvider,
  ProviderError,
  TransferResult,
  VerifiedPayIn,
  VirtualAccount,
} from './payment.provider';

// Flutterwave v3 uses naira amounts. Conversion happens only in this file.
export const koboToNaira = (kobo: bigint) => Number(kobo) / 100;
export const nairaToKobo = (naira: number) => BigInt(Math.round(naira * 100));

export function mapTransferStatus(
  status: string | undefined,
): TransferResult['status'] {
  switch ((status ?? '').toUpperCase()) {
    case 'SUCCESSFUL':
      return 'SUCCESS';
    case 'FAILED':
      return 'FAILED';
    default:
      return 'PENDING'; // NEW, PENDING and anything unknown: not final yet
  }
}

type FlwTransaction = {
  id: number;
  status: string;
  amount: number;
  currency: string;
  tx_ref: string;
  created_at: string;
  customer?: { email?: string };
};

function toVerifiedPayIn(t: FlwTransaction): VerifiedPayIn {
  return {
    providerRef: String(t.id),
    amountKobo: nairaToKobo(t.amount),
    currency: t.currency,
    successful: t.status === 'successful',
    accountRef: t.tx_ref ?? null,
    customerEmail: t.customer?.email ?? null,
    paidAt: new Date(t.created_at),
  };
}

@Injectable()
export class FlutterwaveProvider implements PaymentProvider {
  readonly name = 'flutterwave';
  private readonly logger = new Logger(FlutterwaveProvider.name);
  private readonly baseUrl = 'https://api.flutterwave.com/v3';
  private banksCache: { at: number; banks: Bank[] } | null = null;

  constructor(private readonly config: ConfigService) {}

  async listBanks(): Promise<Bank[]> {
    if (
      this.banksCache &&
      Date.now() - this.banksCache.at < 24 * 60 * 60 * 1000
    ) {
      return this.banksCache.banks;
    }
    const res = await this.request<{ code: string; name: string }[]>(
      'GET',
      '/banks/NG',
    );
    const banks = res.data.map((b) => ({ code: b.code, name: b.name }));
    this.banksCache = { at: Date.now(), banks };
    return banks;
  }

  async resolveAccount(bankCode: string, accountNumber: string) {
    const res = await this.request<{ account_name: string }>(
      'POST',
      '/accounts/resolve',
      {
        account_number: accountNumber,
        account_bank: bankCode,
      },
    );
    return { accountName: res.data.account_name };
  }

  async createVirtualAccount(input: {
    reference: string;
    email: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
    bvn?: string;
  }): Promise<VirtualAccount> {
    const res = await this.request<{
      order_ref: string;
      account_number: string;
      bank_name: string;
    }>('POST', '/virtual-account-numbers', {
      email: input.email,
      is_permanent: true,
      bvn: input.bvn,
      tx_ref: input.reference,
      firstname: input.firstName,
      lastname: input.lastName,
      phonenumber: input.phone ?? undefined,
      narration: `${input.firstName} ${input.lastName} PaySplit`,
    });
    return {
      providerRef: res.data.order_ref,
      accountNumber: res.data.account_number,
      accountName: `${input.firstName} ${input.lastName} PaySplit`,
      bankName: res.data.bank_name,
    };
  }

  // Never trust a webhook body for money. Always re-fetch the transaction.
  async verifyPayIn(providerRef: string): Promise<VerifiedPayIn> {
    const res = await this.request<FlwTransaction>(
      'GET',
      `/transactions/${encodeURIComponent(providerRef)}/verify`,
    );
    return toVerifiedPayIn(res.data);
  }

  async findPayInByReference(reference: string): Promise<VerifiedPayIn | null> {
    try {
      const res = await this.request<FlwTransaction>(
        'GET',
        `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`,
      );
      return toVerifiedPayIn(res.data);
    } catch (err) {
      if (err instanceof ProviderError && /no transaction/i.test(err.message))
        return null;
      throw err;
    }
  }

  // In test mode Flutterwave marks a bank-transfer charge as paid after a few
  // seconds and sends charge.completed, which runs our normal pay-in flow.
  async createTestPayIn(input: {
    reference: string;
    amountKobo: bigint;
    email: string;
  }) {
    if (!this.isTestMode()) {
      throw new ProviderError(
        'Test pay-ins are only allowed with a Flutterwave test key',
        false,
      );
    }
    await this.request('POST', '/charges?type=bank_transfer', {
      tx_ref: input.reference,
      amount: koboToNaira(input.amountKobo),
      currency: 'NGN',
      email: input.email,
      is_permanent: false,
    });
  }

  async transfer(input: {
    reference: string;
    amountKobo: bigint;
    bankCode: string;
    accountNumber: string;
    narration: string;
  }): Promise<TransferResult> {
    try {
      const res = await this.request<{
        id: number;
        status: string;
        complete_message?: string;
      }>('POST', '/transfers', {
        account_bank: input.bankCode,
        account_number: input.accountNumber,
        amount: koboToNaira(input.amountKobo),
        currency: 'NGN',
        debit_currency: 'NGN',
        narration: input.narration,
        reference: this.providerReference(input.reference),
      });
      return {
        providerId: String(res.data.id),
        status: mapTransferStatus(res.data.status),
        reason: res.data.complete_message || undefined,
      };
    } catch (err) {
      // Flutterwave refuses a reference it has already seen. That means our
      // earlier attempt reached them, so look it up instead of paying again.
      if (
        err instanceof ProviderError &&
        /ref already exists/i.test(err.message)
      ) {
        const existing = await this.findTransferByReference(input.reference);
        if (existing) return existing;
        return {
          providerId: null,
          status: 'PENDING',
          reason: 'Duplicate reference; awaiting reconciliation',
        };
      }
      throw err;
    }
  }

  async getTransfer(providerId: string): Promise<TransferResult> {
    const res = await this.request<{
      id: number;
      status: string;
      complete_message?: string;
    }>('GET', `/transfers/${encodeURIComponent(providerId)}`);
    return {
      providerId: String(res.data.id),
      status: mapTransferStatus(res.data.status),
      reason: res.data.complete_message || undefined,
    };
  }

  async findTransferByReference(
    reference: string,
  ): Promise<TransferResult | null> {
    const ref = this.providerReference(reference);
    const res = await this.request<
      {
        id: number;
        status: string;
        reference: string;
        complete_message?: string;
      }[]
    >('GET', `/transfers?reference=${encodeURIComponent(ref)}`);
    const match = res.data.find((t) => t.reference === ref);
    if (!match) return null;
    return {
      providerId: String(match.id),
      status: mapTransferStatus(match.status),
      reason: match.complete_message || undefined,
    };
  }

  // In Flutterwave test mode a transfer stays pending forever unless its
  // reference ends in "_PMCK" (their documented way to mock a completed
  // transfer). Only ever applied with a TEST secret key.
  private providerReference(reference: string) {
    return this.isTestMode() ? `${reference}_PMCK` : reference;
  }

  private isTestMode() {
    return (this.config.get<string>('FLW_SECRET_KEY') ?? '').includes('_TEST');
  }

  // Maps a reference coming back from Flutterwave to ours.
  static ourReference(providerReference: string) {
    return providerReference.replace(/_PMCK(_ST_F)?$/, '');
  }

  // Flutterwave sends the secret hash we set in the dashboard in "verif-hash".
  isValidWebhook(
    headers: Record<string, string | string[] | undefined>,
  ): boolean {
    const received = headers['verif-hash'];
    const expected = this.config.get<string>('FLW_SECRET_HASH') ?? '';
    if (typeof received !== 'string' || received.length !== expected.length)
      return false;
    return timingSafeEqual(Buffer.from(received), Buffer.from(expected));
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ data: T }> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.get('FLW_SECRET_KEY')}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      // Network error or timeout: we don't know whether Flutterwave got it.
      throw new ProviderError(
        `Flutterwave unreachable: ${(err as Error).message}`,
        true,
      );
    }

    const json = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: T;
    };
    if (!res.ok || json.status !== 'success') {
      const message = json.message ?? `HTTP ${res.status}`;
      this.logger.warn(
        `Flutterwave ${method} ${path.split('?')[0]} failed: ${message}`,
      );
      // An IP whitelist error is our setup, not the payment: once the server's
      // IP is whitelisted the same request works, so let the jobs retry it.
      const retryable =
        res.status >= 500 || res.status === 429 || /whitelist/i.test(message);
      throw new ProviderError(message, retryable);
    }
    return { data: json.data as T };
  }
}
