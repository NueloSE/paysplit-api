import { decrypt, encrypt, hashToken, maskTail } from './crypto';

const key = 'a'.repeat(64);

describe('crypto helpers', () => {
  it('encrypts and decrypts', () => {
    const stored = encrypt('0690000031', key);
    expect(stored).not.toContain('0690000031');
    expect(decrypt(stored, key)).toBe('0690000031');
  });

  it('fails if the ciphertext was tampered with', () => {
    const [iv, tag, data] = encrypt('0690000031', key).split(':');
    const tampered = [
      iv,
      tag,
      (data[0] === 'a' ? 'b' : 'a') + data.slice(1),
    ].join(':');
    expect(() => decrypt(tampered, key)).toThrow();
  });

  it('hashes tokens deterministically', () => {
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abc')).not.toBe('abc');
  });

  it('masks all but the last 4 characters', () => {
    expect(maskTail('22222222222')).toBe('*******2222');
  });
});
