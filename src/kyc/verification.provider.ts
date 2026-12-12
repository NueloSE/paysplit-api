// The KYC interface the app depends on. Each region plugs in its own adapter.

export type IdentityType = 'BVN' | 'NIN';

export type IdentityLookup = {
  found: boolean;
  firstName?: string;
  lastName?: string;
};

export type SelfieMatch = { match: boolean; confidence: number };
export type Liveness = { live: boolean; probability: number };

export interface VerificationProvider {
  readonly name: string;
  lookupIdentity(type: IdentityType, idNumber: string): Promise<IdentityLookup>;
  matchSelfie(
    type: IdentityType,
    idNumber: string,
    imageBase64: string,
  ): Promise<SelfieMatch>;
  checkLiveness(imageBase64: string): Promise<Liveness>;
}

export class VerificationProviderError extends Error {}
