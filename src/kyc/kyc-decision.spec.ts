import { decideSelfie } from './kyc-decision';

const thresholds = { minFaceMatch: 90, minLiveness: 80 };

describe('decideSelfie', () => {
  it('approves when face match and liveness both pass', () => {
    expect(
      decideSelfie(
        { match: true, confidence: 99.8 },
        { live: true, probability: 98 },
        thresholds,
        1,
      ),
    ).toEqual({
      status: 'APPROVED',
      reason: null,
    });
  });

  it('asks for a retry when the face does not match', () => {
    const d = decideSelfie(
      { match: false, confidence: 40 },
      { live: true, probability: 98 },
      thresholds,
      1,
    );
    expect(d).toEqual({ status: 'ACTION_REQUIRED', reason: 'FACE_MISMATCH' });
  });

  it('treats a "match" below our threshold as a mismatch', () => {
    const d = decideSelfie(
      { match: true, confidence: 85 },
      { live: true, probability: 98 },
      thresholds,
      1,
    );
    expect(d.reason).toBe('FACE_MISMATCH');
  });

  it('asks for a retry when liveness fails', () => {
    const d = decideSelfie(
      { match: true, confidence: 99 },
      { live: true, probability: 50 },
      thresholds,
      2,
    );
    expect(d).toEqual({ status: 'ACTION_REQUIRED', reason: 'LIVENESS_FAILED' });
  });

  it('rejects after the third failed attempt', () => {
    const d = decideSelfie(
      { match: false, confidence: 10 },
      { live: false, probability: 0 },
      thresholds,
      3,
    );
    expect(d.status).toBe('REJECTED');
  });
});
