import { BadRequestException, Injectable } from '@nestjs/common';
import { DojahProvider } from './dojah.provider';
import { VerificationProvider } from './verification.provider';

// Picks the KYC provider for the user's country. Adding a market means
// writing one adapter and adding a line here; the KYC flow doesn't change.
@Injectable()
export class KycRegionRouter {
  constructor(private readonly dojah: DojahProvider) {}

  providerFor(country: string | null): VerificationProvider {
    switch (country) {
      case 'NG':
        return this.dojah;
      default:
        throw new BadRequestException(
          'Identity verification is not available in your country yet.',
        );
    }
  }
}
