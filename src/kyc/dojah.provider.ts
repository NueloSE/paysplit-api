import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IdentityLookup,
  IdentityType,
  Liveness,
  SelfieMatch,
  VerificationProvider,
  VerificationProviderError,
} from './verification.provider';

// Nigeria KYC through Dojah. The base URL decides sandbox vs live.
@Injectable()
export class DojahProvider implements VerificationProvider {
  readonly name = 'dojah';
  private readonly logger = new Logger(DojahProvider.name);

  constructor(private readonly config: ConfigService) {}

  async lookupIdentity(
    type: IdentityType,
    idNumber: string,
  ): Promise<IdentityLookup> {
    const path =
      type === 'BVN'
        ? `/api/v1/kyc/bvn/basic?bvn=${encodeURIComponent(idNumber)}`
        : `/api/v1/kyc/nin?nin=${encodeURIComponent(idNumber)}`;
    try {
      const entity = await this.request<{
        first_name?: string;
        last_name?: string;
      }>('GET', path);
      return {
        found: true,
        firstName: entity.first_name,
        lastName: entity.last_name,
      };
    } catch (err) {
      if (err instanceof NotFound) return { found: false };
      throw err;
    }
  }

  async matchSelfie(
    type: IdentityType,
    idNumber: string,
    imageBase64: string,
  ): Promise<SelfieMatch> {
    const body =
      type === 'BVN'
        ? { bvn: idNumber, selfie_image: imageBase64 }
        : { nin: idNumber, selfie_image: imageBase64 };
    const entity = await this.request<{
      selfie_verification?: { match?: boolean; confidence_value?: number };
    }>('POST', `/api/v1/kyc/${type.toLowerCase()}/verify`, body);
    return {
      match: entity.selfie_verification?.match === true,
      confidence: entity.selfie_verification?.confidence_value ?? 0,
    };
  }

  async checkLiveness(imageBase64: string): Promise<Liveness> {
    const entity = await this.request<{
      liveness?: { liveness_check?: boolean; liveness_probability?: number };
    }>('POST', '/api/v1/ml/liveness', { image: imageBase64 });
    return {
      live: entity.liveness?.liveness_check === true,
      probability: entity.liveness?.liveness_probability ?? 0,
    };
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.config.get('DOJAH_BASE_URL')}${path}`, {
        method,
        headers: {
          AppId: this.config.get<string>('DOJAH_APP_ID')!,
          // Dojah takes the raw secret key, not "Bearer ...".
          Authorization: this.config.get<string>('DOJAH_SECRET_KEY')!,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new VerificationProviderError(
        `Dojah unreachable: ${(err as Error).message}`,
      );
    }

    const json = (await res.json().catch(() => ({}))) as {
      entity?: T;
      error?: string;
    };
    if (res.status === 404 || res.status === 400) {
      throw new NotFound(json.error ?? 'Not found');
    }
    if (!res.ok || !json.entity) {
      this.logger.warn(
        `Dojah ${method} ${path.split('?')[0]} failed: ${res.status} ${json.error ?? ''}`,
      );
      throw new VerificationProviderError(
        json.error ?? `Dojah error ${res.status}`,
      );
    }
    return json.entity;
  }
}

class NotFound extends VerificationProviderError {}
