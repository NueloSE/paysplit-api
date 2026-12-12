// The only payment interface the rest of the app knows about. Everything
// provider-specific (naira vs kobo, field names, status words) stays in the adapter.

export type Bank = { code: string; name: string };

export type VirtualAccount = {
  providerRef: string;
  accountNumber: string;
  accountName: string;
  bankName: string;
};

export type TransferStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export type TransferResult = {
  providerId: string | null;
  status: TransferStatus;
  reason?: string;
};

export type VerifiedPayIn = {
  providerRef: string; // the provider's transaction id
  amountKobo: bigint;
  currency: string;
  successful: boolean;
  accountRef: string | null; // which virtual account it was paid into
  customerEmail: string | null;
  paidAt: Date;
};

export class ProviderError extends Error {
  // retryable = the provider might be fine on a later attempt (timeouts, 5xx)
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface PaymentProvider {
  readonly name: string;
  listBanks(): Promise<Bank[]>;
  resolveAccount(
    bankCode: string,
    accountNumber: string,
  ): Promise<{ accountName: string }>;
  createVirtualAccount(input: {
    reference: string;
    email: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
    bvn?: string;
  }): Promise<VirtualAccount>;
  verifyPayIn(providerRef: string): Promise<VerifiedPayIn>;
  transfer(input: {
    reference: string;
    amountKobo: bigint;
    bankCode: string;
    accountNumber: string;
    narration: string;
  }): Promise<TransferResult>;
  getTransfer(providerId: string): Promise<TransferResult>;
  findTransferByReference(reference: string): Promise<TransferResult | null>;
  isValidWebhook(
    headers: Record<string, string | string[] | undefined>,
  ): boolean;
  // Sandbox only: asks the provider to create a payment that it completes on
  // its own, so the normal pay-in webhook flow runs. Throws in live mode.
  createTestPayIn(input: {
    reference: string;
    amountKobo: bigint;
    email: string;
  }): Promise<void>;
  // Looks a pay-in up by the reference we gave it (null if none yet).
  findPayInByReference(reference: string): Promise<VerifiedPayIn | null>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
