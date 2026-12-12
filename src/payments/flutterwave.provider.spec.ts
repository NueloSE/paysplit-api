import {
  koboToNaira,
  mapTransferStatus,
  nairaToKobo,
} from './flutterwave.provider';

describe('Flutterwave adapter helpers', () => {
  it('converts between kobo and naira without losing kobo', () => {
    expect(koboToNaira(100050n)).toBe(1000.5);
    expect(nairaToKobo(1000.5)).toBe(100050n);
    expect(nairaToKobo(0.1 + 0.2)).toBe(30n); // float noise is rounded away
    expect(nairaToKobo(600000)).toBe(60000000n);
  });

  it('only treats SUCCESSFUL and FAILED as final', () => {
    expect(mapTransferStatus('SUCCESSFUL')).toBe('SUCCESS');
    expect(mapTransferStatus('FAILED')).toBe('FAILED');
    expect(mapTransferStatus('NEW')).toBe('PENDING');
    expect(mapTransferStatus('PENDING')).toBe('PENDING');
    expect(mapTransferStatus(undefined)).toBe('PENDING');
  });
});
