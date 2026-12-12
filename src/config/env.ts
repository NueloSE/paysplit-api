import { z } from 'zod';

// The app refuses to start if any of these are missing or malformed.
const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().default(3000),
  // True while running against provider sandboxes (test keys). Turns on
  // test-only helpers such as the sandbox BVN. Separate from NODE_ENV so a
  // deployed server can run in production mode with sandbox keys.
  SANDBOX_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  APP_URL: z.string().url(),
  DATABASE_URL: z.string().startsWith('postgres'),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().length(64), // 32 bytes as hex

  FLW_SECRET_KEY: z.string().min(10),
  FLW_SECRET_HASH: z.string().min(10),

  DOJAH_APP_ID: z.string().min(5),
  DOJAH_SECRET_KEY: z.string().min(5),
  DOJAH_BASE_URL: z.string().url(),

  BREVO_API_KEY: z.string().startsWith('xkeysib-'),
  // Must be a sender verified in Brevo.
  EMAIL_FROM: z.string().email(),
  EMAIL_FROM_NAME: z.string().min(1).default('PaySplit'),

  // KYC pass marks. Kept in config so they can be tuned without code changes.
  KYC_MIN_FACE_MATCH: z.coerce.number().default(90),
  KYC_MIN_LIVENESS: z.coerce.number().default(80),

  // Limits for verified users, in kobo.
  LIMIT_PER_TRANSFER_KOBO: z.coerce.bigint().default(100_000_000n), // NGN 1,000,000
  LIMIT_DAILY_PAYOUT_KOBO: z.coerce.bigint().default(500_000_000n), // NGN 5,000,000
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map(
      (i) => `${i.path.join('.')}: ${i.message}`,
    );
    throw new Error(`Invalid environment:\n${problems.join('\n')}`);
  }
  return result.data;
}
