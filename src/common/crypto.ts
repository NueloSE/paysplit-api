import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

export function randomToken(): string {
  return randomBytes(32).toString('hex');
}

// Tokens are stored as a SHA-256 hash. They are long and random, so a fast
// hash is fine here (passwords use argon2 instead).
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// AES-256-GCM for data we must be able to read back (beneficiary account numbers).
// Stored as iv:authTag:ciphertext, all hex.
export function encrypt(plain: string, keyHex: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    iv.toString('hex'),
    cipher.getAuthTag().toString('hex'),
    data.toString('hex'),
  ].join(':');
}

export function decrypt(stored: string, keyHex: string): string {
  const [iv, tag, data] = stored.split(':');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(keyHex, 'hex'),
    Buffer.from(iv, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

export function maskTail(value: string, visible = 4): string {
  return (
    '*'.repeat(Math.max(0, value.length - visible)) + value.slice(-visible)
  );
}
