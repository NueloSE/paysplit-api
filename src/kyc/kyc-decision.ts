import { KycStatus } from '@prisma/client';
import { Liveness, SelfieMatch } from './verification.provider';

export const MAX_SELFIE_ATTEMPTS = 3;

export type KycDecision = { status: KycStatus; reason: string | null };

// Approve only when BOTH the face match and the liveness check pass.
// A failed attempt can be retried until the limit, then it is rejected.
export function decideSelfie(
  face: SelfieMatch,
  liveness: Liveness,
  thresholds: { minFaceMatch: number; minLiveness: number },
  attemptNumber: number,
): KycDecision {
  const faceOk = face.match && face.confidence >= thresholds.minFaceMatch;
  const liveOk =
    liveness.live && liveness.probability >= thresholds.minLiveness;

  if (faceOk && liveOk) return { status: 'APPROVED', reason: null };

  const reason = !faceOk ? 'FACE_MISMATCH' : 'LIVENESS_FAILED';
  if (attemptNumber >= MAX_SELFIE_ATTEMPTS)
    return { status: 'REJECTED', reason };
  return { status: 'ACTION_REQUIRED', reason };
}

export const reasonMessages: Record<string, string> = {
  ID_NOT_FOUND: 'We could not find that ID number. Check it and try again.',
  FACE_MISMATCH:
    'Your selfie did not match the photo on your ID record. Retake it in good light, facing the camera.',
  LIVENESS_FAILED:
    'We could not confirm a live selfie. Take a fresh photo of your face (not a photo of a photo).',
};
