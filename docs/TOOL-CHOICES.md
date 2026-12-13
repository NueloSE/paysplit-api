# Tool choices and why

Constraints from the brief: **real sandboxes (no mocks), free tools only**, and Nigerian KYC with liveness. I also had no registered business and no business email, which ruled out several providers.

## Language and framework: TypeScript + NestJS (Node.js 20)
- TypeScript catches money and type mistakes at compile time. I use `BigInt` for kobo, and strict mode is on.
- NestJS modules and dependency injection fit the "core + provider adapters" design. I can swap a real provider for a fake one in tests with one line.
- `@nestjs/swagger` produces the OpenAPI spec from the code, so the docs can't drift from the API.

## Database: PostgreSQL on Neon (free) + Prisma
- Money correctness depends on database features: transactions, row locks (`SELECT … FOR UPDATE`) and unique constraints. Postgres has all three.
- Neon gives a free hosted Postgres. I used one database for development and tests and a separate one for production.
- Prisma gives typed queries and versioned migrations. The few places that need a row lock use a raw query.

## Payments and virtual accounts: Flutterwave (test mode)
I tried the providers suggested in the brief first:
- **Paystack:** dedicated virtual accounts were refused on two fresh accounts ("Dedicated NUBAN is not available for your business"), and payouts were blocked ("You cannot initiate third party payouts as a starter business").
- **Monnify:** onboarding needed a registered business.
- **Flutterwave** worked in test mode for all three things PaySplit needs:
  - permanent virtual accounts
  - transfers (payouts)
  - bank account name lookup

  It also rejects a duplicate transfer reference ("Payout with this ref already exists"), which backs up our no-double-payment design.

## KYC: Dojah (sandbox)
- Dojah covers BVN lookup, NIN lookup, selfie face match and liveness in one provider, and it's suggested in the brief. All the checks passed in the sandbox.
- The other Nigerian provider I looked at needed a company email to sign up.
- KYC sits behind a `VerificationProvider` interface with a region router, so adding another country's provider later means writing one adapter.

## Email: Brevo (free plan, HTTP API)
- I started with **Resend**. Without a verified custom domain, its free mode only delivers to the account owner's own email address, so reviewers would never get their verification emails.
- Sending through Gmail over **SMTP** isn't possible either, because Render's free tier blocks outbound SMTP ports (25, 465 and 587).
- **Brevo's** free plan (300 emails a day) sends to anyone over an **HTTPS API**, with a single verified sender address. Because email sits behind the `EmailProvider` interface, the switch was a one-file change.

## Hosting: Render (free web service)
- PaySplit needs a **long-running server**: it receives webhooks and runs scheduled jobs every minute. Serverless hosting such as Vercel (also suggested in the brief) would need a separate scheduler and has short function time limits. Render runs a normal Node process for free.
- `render.yaml` keeps the deployment setup in the repo.
- **Trade-offs:** the free tier sleeps after 15 idle minutes, so a free cron-job.org job calls `/health` every 10 minutes to keep it awake. Free services share outbound IP ranges, which matters for Flutterwave (see limitations).

## Scheduled jobs: `@nestjs/schedule` (in-process cron)
- My first plan was pg-boss, a Postgres-backed job queue. For one server instance, in-process cron is simpler and has no extra moving parts.
- Reliability comes from the **database, not the scheduler**. Jobs look for work by its state (pending transfers, unsplit salaries, unprocessed webhooks). If the server sleeps or restarts, the next tick picks up anything missed.

## Smaller choices
- **argon2** for passwords, because it's the current recommendation and harder to brute-force than bcrypt.
- **pino** for fast structured JSON logs with built-in redaction.
- **zod** to validate environment variables at startup; **class-validator** for request validation.
- **pdfkit** for PDF receipts and statements, with no headless browser needed.
- **Jest + Supertest** for tests. The end-to-end tests use a real Postgres, because locks and unique constraints are exactly what needs testing.
- **cron-job.org (free)** for the keep-alive ping.

Back to the [README](../README.md).
