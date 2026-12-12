# PaySplit API

PaySplit takes a user's salary as it arrives and splits it automatically by rules the user sets: a percentage into savings, a fixed amount to their mother, and so on. Every naira is recorded in a double-entry ledger.

This repository is the backend: a REST API for separate web and mobile clients, plus the engine behind it. It covers KYC, the split engine, the ledger, scheduled jobs and payouts.

| | |
|---|---|
| Live API | https://paysplit-api-vxho.onrender.com |
| API docs (Swagger) | https://paysplit-api-vxho.onrender.com/docs |
| OpenAPI spec | [docs/openapi.json](docs/openapi.json) |
| Postman collection | [docs/paysplit.postman_collection.json](docs/paysplit.postman_collection.json) |

Everything runs on provider **sandboxes in test mode**. No real money moves.

---

## Contents

1. [What it does](#what-it-does)
2. [Try it on the live server](#try-it-on-the-live-server)
3. [Run it locally](#run-it-locally)
4. [How it works](#how-it-works)
5. [Security](#security)
6. [Tool choices and why](#tool-choices-and-why)
7. [Known limitations](#known-limitations)
8. [Not built yet](#not-built-yet)

---

## What it does

- **Auth:** sign up, verify email, log in, refresh, log out, and forgot, reset or change password.
  - Access tokens are short-lived JWTs (15 minutes).
  - Refresh tokens rotate, and reuse is detected.
  - There are user and admin roles.
- **KYC (Nigeria):** BVN or NIN lookup, then a selfie face match and liveness check, through Dojah.
  - Money can't move until KYC is approved.
  - Verified users have transfer limits: ₦1,000,000 per transfer and ₦5,000,000 per day.
- **Salary account:** after KYC, each user gets a dedicated Flutterwave virtual account. A pay-in to it triggers the split automatically.
- **Wallets:** internal savings pots (ledger only), with full CRUD. Money can be moved back to the salary account.
- **Beneficiaries:** external bank accounts, with full CRUD. The account name is resolved with Flutterwave before saving.
- **Split rules:** a fixed amount or a percentage, with a priority from 1 to 10. Rules start as drafts and can be activated or paused. There is one rule per destination.
- **Split runs:**
  - Automatic, once per salary payment.
  - Manual ("Run now"), using only money that hasn't been allocated yet.
  - Preview, to see what a run would do without moving money.
- **Payouts:** real Flutterwave sandbox transfers to beneficiaries, confirmed by webhook and by polling.
- **History:** a transaction list with filters and search, transaction detail, PDF and JSON receipts, CSV, PDF and JSON statements, and a dashboard.
- **Notifications:** in-app notifications plus emails for:
  - KYC approved or rejected
  - salary account ready
  - salary received
  - split finished
  - transfer succeeded or failed
  - new login
  - salary reminder
- **Admin:**
  - stats
  - user search and detail
  - salary payments
  - a **test salary pay-in** that goes through the real Flutterwave payment and webhook flow
- **Background jobs:**
  - transfer reconciliation
  - webhook retries
  - catch-up for unsplit salaries
  - test pay-in confirmation
  - daily salary reminders

---

## Try it on the live server

Use Swagger at `/docs`, or import the Postman collection and set the variables `customerEmail`, `customerPassword`, `adminEmail`, `adminPassword` and `selfieBase64`. The Postman requests are already in this order.

> The server runs on Render's free tier. If nobody has used it for a while, the first request can take about 50 seconds while it wakes up.

### As a customer
1. `POST /api/v1/auth/signup`, then click the link in the verification email. Check spam too, because emails come from a Gmail address through Brevo.
2. `POST /api/v1/auth/login`, then use the `accessToken` as a Bearer token.
3. `POST /api/v1/kyc/identity` with `{"idType":"BVN","idNumber":"22222222222"}` (Dojah's sandbox BVN).
4. `POST /api/v1/kyc/selfie` with the same BVN and a base64 selfie (JPEG or PNG, no `data:` prefix).
5. `POST /api/v1/salary-account` gives you a Flutterwave virtual account.
6. `POST /api/v1/wallets`, then `POST /api/v1/beneficiaries`. The sandbox account `0690000031` at bank `044` succeeds.
7. `POST /api/v1/rules` for each destination, then `POST /api/v1/rules/{id}/activate`.
8. `POST /api/v1/splits/preview` shows what a ₦600,000 salary would do.

### As an admin (the employer)
Admin accounts can only be created with the seed script. The reviewer login is provided with the submission.

9. `GET /api/v1/admin/users?q=<customer email>` to find the customer.
10. `POST /api/v1/admin/users/{id}/pay-ins` with `{"amountKobo":60000000}` and an `Idempotency-Key` header.
11. `GET /api/v1/admin/pay-ins/{id}`. Within about a minute it moves from `REQUESTED` to `CONFIRMED` and shows the split breakdown.

### Back as the customer
12. `GET /api/v1/dashboard`, `GET /api/v1/transactions`, `GET /api/v1/transactions/{id}/receipt` and `GET /api/v1/statements`.

All amounts are **integers in kobo** (₦1 = 100 kobo).

---

## Run it locally

**Requirements:**
- Node.js 20
- A Postgres database (a free Neon database works)
- Sandbox accounts with Flutterwave (test mode), Dojah and Brevo

```bash
npm install
cp .env.example .env              # fill in the values; every variable is explained in the file
npx prisma migrate deploy         # create the tables
npm run start:dev                 # http://localhost:3000/docs
```

Create an admin:

```bash
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='Str0ngPassword' npm run seed:admin:dev
# add ADMIN_RESET_PASSWORD=true to reset the password of an existing admin
```

To receive Flutterwave webhooks locally, expose port 3000 with a tunnel. Then set `<url>/api/v1/webhooks/flutterwave` and your `FLW_SECRET_HASH` in Flutterwave → Settings → Webhooks.

### Tests

```bash
npm test               # unit tests: split engine, ledger rules, money, crypto, documents
npm run test:e2e       # end-to-end tests against a real Postgres, with fake payment and email providers
npm run test:live      # optional: calls the real Dojah and Flutterwave sandboxes
```

There are 41 unit tests and 51 end-to-end tests. The end-to-end tests cover these cases:
- a duplicate webhook is ignored
- the same salary is never split twice
- two simultaneous runs can't spend the same money
- a failed transfer is reversed in the ledger
- an Idempotency-Key replay returns the first result
- statements reconcile with the ledger

### Other scripts

```bash
npm run openapi:export   # regenerate docs/openapi.json from the code
npm run lint
```

### Deploying

`render.yaml` describes the Render service. The build runs `prisma generate` and `nest build`, and the start command runs `prisma migrate deploy` before starting the app, so migrations always run before new code serves traffic. Secrets are set in the Render dashboard, never in the repo.

---

## How it works

### Project layout

```
src/
  auth/ users/                 sign up, tokens, profile, data export
  kyc/                         KYC flow; VerificationProvider interface + Dojah adapter + region router
  accounts/                    salary (virtual) account
  wallets/ beneficiaries/ rules/
  split/                       the split engine: pure functions, no database or network
  splits/                      runs (auto + manual), transfers, Flutterwave webhooks
  ledger/                      double-entry ledger
  payments/                    PaymentProvider interface + Flutterwave adapter
  email/                       EmailProvider interface + Brevo adapter
  transactions/ dashboard/     history, receipts, statements, dashboard
  notifications/ audit/ admin/ jobs/
  common/                      guards, locks, idempotency, money and crypto helpers
```

The core code never calls a provider directly. It talks to three interfaces: `PaymentProvider`, `VerificationProvider` and `EmailProvider`. Each provider is one adapter file. That is why switching email from Resend to Brevo changed a single file, and why the tests can swap in fake providers.

### Money

- Amounts are stored as **integer kobo** (`BigInt`) everywhere. Floats are never used for money. The conversion to naira happens only inside the Flutterwave adapter, because Flutterwave's API takes naira.
- Percentages are stored in **basis points** (10% = 1000).

### The split engine

`src/split/split-engine.ts` is a pure function: rules and amounts go in, a plan comes out. It works like this:

1. Rules run by **priority** (1 first). With equal priority, the older rule goes first.
2. Percentage rules use the **original salary** as the base, not what's left after earlier rules.
3. Percentages are **rounded down** to whole kobo, so the total can never exceed the salary. Leftover kobo stay in the salary account.
4. A rule that doesn't fit in what's left is **skipped, never partly paid**. The requested and available amounts are recorded, so the user can see why.
5. Payout limits apply only to beneficiary transfers. Moving money into your own wallet isn't limited.
6. Active percentage rules can't add up to more than 100%.

**Example:** with ₦600,000, a 20% wallet rule and a ₦50,000 beneficiary rule, ₦120,000 goes to the wallet, ₦50,000 goes to the beneficiary, and ₦430,000 stays in the salary account.

### Double-entry ledger

Every movement is a ledger transaction whose entries balance: total debits equal total credits, and `assertBalanced` rejects anything else. Entries are **insert-only**, and balances are always **calculated from the entries**, never stored and updated. A mistake is fixed with a new reversing posting, never by editing an old one.

| Event | Debit | Credit |
|---|---|---|
| Salary received | Provider cash | User salary |
| Allocate to wallet | User salary | Wallet |
| Beneficiary transfer started | User salary | Payout pending |
| Transfer succeeded | Payout pending | Provider cash |
| Transfer failed (reversal) | Payout pending | User salary |
| Wallet → salary account | Wallet | User salary |

Each posting has a unique `reference`, so posting the same event twice does nothing.

### Not paying twice, and not splitting twice

- **One automatic split per salary payment.** The run is keyed by the salary payment id with a unique constraint.
- **Row lock:** every operation that spends from a user's salary balance first locks that user's salary account row (`SELECT … FOR UPDATE`) inside the database transaction. This covers automatic runs, manual runs and wallet moves. Two simultaneous runs therefore happen one after the other, and the second only sees what's left.
- **Idempotency keys:** endpoints that move money require an `Idempotency-Key` header (`/splits/run`, `/wallets/{id}/move-to-salary`, admin pay-ins). Repeating a request with the same key returns the first result.
- **Deterministic transfer reference:** every transfer is sent as `ps_<allocation id>`, so even if a request is retried, Flutterwave rejects a second payout with the same reference.
- **Pending is not success.** A transfer is only marked successful when Flutterwave confirms it, by webhook or by polling.
  - Before any retry, the job asks Flutterwave for the transfer by reference, so a transfer that actually went through is never sent again.
  - Status only moves forward: a successful or failed transfer can't go back to pending.
- **Provider calls happen after the database commit,** so a slow or failing provider can't leave half-saved money records.

### Webhooks

`POST /api/v1/webhooks/flutterwave`:
1. Checks the `verif-hash` header with a constant-time comparison.
2. Stores the event. A unique key per event means a replayed webhook is ignored.
3. Fetches the charge or transfer from Flutterwave's API instead of trusting the webhook body.
4. Always answers 200 once the event is stored. If processing fails, a background job retries it up to 5 times.

### Background jobs

These are in-process cron jobs (`@nestjs/schedule`), and their state lives in the database:

| Every | Job |
|---|---|
| 1 min | Reconcile pending or retrying transfers with Flutterwave, and confirm admin test pay-ins by polling |
| 5 min | Retry failed webhook events; split any confirmed salary that was missed |
| Daily 09:00 (Lagos) | "Salary expected soon" reminders |

Each job skips a tick if its previous run is still going.

### Admin test pay-in

There is no button in the Flutterwave sandbox to send money into a virtual account. So the admin pay-in creates a **real Flutterwave test bank-transfer charge** with reference `adminpay-<id>`.

When Flutterwave completes it, the normal path runs: `charge.completed` webhook, then verify with Flutterwave, then record the salary, then the automatic split. A polling job does the same if the webhook is late. These payments are marked as test payments on the dashboard and in the admin views.

---

## Security

- **Authorization:**
  - Every route needs a valid token unless it's marked public.
  - Admin routes need the admin role.
  - Every query is scoped to the logged-in user, so another user's id returns 404.
- **Email verification** is required before most routes. **KYC approval** is required before anything that moves money (activating rules, the salary account, split runs, wallet moves).
- **Passwords** are hashed with argon2.
- **Email, reset and refresh tokens** are random, stored only as SHA-256 hashes, single-use and expiring.
- **Refresh token reuse** logs the user out everywhere.
- **No user enumeration:** signup, login and forgot-password give the same answer whether or not the email exists. Login even does the same password-hash work for unknown emails, so response times don't give it away.
- **Personal data:**
  - Beneficiary account numbers are encrypted with AES-256-GCM and only ever returned masked.
  - BVN and NIN are never stored in full: only the last 4 digits, plus an HMAC that checks the selfie step uses the same number.
  - Selfies are never stored.
  - Logs redact tokens, passwords, identity numbers, selfies and account numbers.
- **Input validation:** every body and query is validated, and unknown fields are rejected.
- **Rate limits:** 100 requests a minute by default; 5 a minute on auth and KYC; 10 a minute on Run now, wallet moves and admin pay-ins.
- **Helmet** security headers; request bodies are capped at 5 MB.
- **Audit log** for logins (including failed ones), password changes, KYC submissions, rule, wallet and beneficiary changes, manual runs, admin pay-ins and data exports.
- **Configuration:** the app refuses to start if any environment variable is missing or malformed. Secrets live only in `.env` (gitignored) and in Render's environment.
- **Email links:**
  - The verification link works on a click.
  - The password-reset link only opens a form. A link must never change a password by itself, because email scanners open links automatically.

---

## Tool choices and why

Constraints from the brief: **real sandboxes (no mocks), free tools only**, and Nigerian KYC with liveness. I also had no registered business and no business email, which ruled out several providers.

### Language and framework: TypeScript + NestJS (Node.js 20)
- TypeScript catches money and type mistakes at compile time. I use `BigInt` for kobo, and strict mode is on.
- NestJS modules and dependency injection fit the "core + provider adapters" design. I can swap a real provider for a fake one in tests with one line.
- `@nestjs/swagger` produces the OpenAPI spec from the code, so the docs can't drift from the API.

### Database: PostgreSQL on Neon (free) + Prisma
- Money correctness depends on database features: transactions, row locks (`SELECT … FOR UPDATE`) and unique constraints. Postgres has all three.
- Neon gives a free hosted Postgres. I used one database for development and tests and a separate one for production.
- Prisma gives typed queries and versioned migrations. The few places that need a row lock use a raw query.

### Payments and virtual accounts: Flutterwave (test mode)
I tried the providers suggested in the brief first:
- **Paystack:** dedicated virtual accounts were refused on two fresh accounts ("Dedicated NUBAN is not available for your business"), and payouts were blocked ("You cannot initiate third party payouts as a starter business").
- **Monnify:** onboarding needed a registered business.
- **Flutterwave** worked in test mode for all three things PaySplit needs:
  - permanent virtual accounts
  - transfers (payouts)
  - bank account name lookup

  It also rejects a duplicate transfer reference ("Payout with this ref already exists"), which backs up our no-double-payment design.

### KYC: Dojah (sandbox)
- Dojah covers BVN lookup, NIN lookup, selfie face match and liveness in one provider, and it's suggested in the brief. All the checks passed in the sandbox.
- The other Nigerian provider I looked at needed a company email to sign up.
- KYC sits behind a `VerificationProvider` interface with a region router, so adding another country's provider later means writing one adapter.

### Email: Brevo (free plan, HTTP API)
- I started with **Resend**. Without a verified custom domain, its free mode only delivers to the account owner's own email address, so reviewers would never get their verification emails.
- Sending through Gmail over **SMTP** isn't possible either, because Render's free tier blocks outbound SMTP ports (25, 465 and 587).
- **Brevo's** free plan (300 emails a day) sends to anyone over an **HTTPS API**, with a single verified sender address. Because email sits behind the `EmailProvider` interface, the switch was a one-file change.

### Hosting: Render (free web service)
- PaySplit needs a **long-running server**: it receives webhooks and runs scheduled jobs every minute. Serverless hosting such as Vercel (also suggested in the brief) would need a separate scheduler and has short function time limits. Render runs a normal Node process for free.
- `render.yaml` keeps the deployment setup in the repo.
- **Trade-offs:** the free tier sleeps after 15 idle minutes, so a free cron-job.org job calls `/health` every 10 minutes to keep it awake. Free services share outbound IP ranges, which matters for Flutterwave (see limitations).

### Scheduled jobs: `@nestjs/schedule` (in-process cron)
- My first plan was pg-boss, a Postgres-backed job queue. For one server instance, in-process cron is simpler and has no extra moving parts.
- Reliability comes from the **database, not the scheduler**. Jobs look for work by its state (pending transfers, unsplit salaries, unprocessed webhooks). If the server sleeps or restarts, the next tick picks up anything missed.

### Smaller choices
- **argon2** for passwords, because it's the current recommendation and harder to brute-force than bcrypt.
- **pino** for fast structured JSON logs with built-in redaction.
- **zod** to validate environment variables at startup; **class-validator** for request validation.
- **pdfkit** for PDF receipts and statements, with no headless browser needed.
- **Jest + Supertest** for tests. The end-to-end tests use a real Postgres, because locks and unique constraints are exactly what needs testing.
- **cron-job.org (free)** for the keep-alive ping.

---

## Known limitations

These are mostly sandbox and free-tier effects:

- **Test pay-ins don't land in the user's own virtual account number.** The Flutterwave sandbox can't simulate a transfer into a virtual account, so admin pay-ins use a test bank-transfer charge. It is matched to the user by its `adminpay-<id>` reference. In production, real pay-ins arrive on the virtual account and are matched the same way, through the `charge.completed` webhook.
- **Test virtual account numbers can repeat** across customers in Flutterwave's sandbox. Pay-ins are matched by reference, not by account number alone.
- **Flutterwave IP whitelisting:** transfers only work from whitelisted IPs, but Flutterwave doesn't accept IP ranges. Render's free tier shares outbound ranges (`74.220.51.0/24`, `74.220.59.0/24`), and the app logs its current outbound IP at startup. If Render's IP changes, transfers wait in `RETRYING` until that IP is whitelisted, and then the reconcile job completes them. Nothing is lost or paid twice.
- **Cold starts:** see the Render notes above.
- **Emails may land in spam,** because they're sent "from" a Gmail address through Brevo. A verified custom domain fixes this.
- **The Dojah sandbox always matches.** The rejection paths (no match, low liveness) are covered by tests with mocked responses.
- **Only Nigeria (`NG`) is supported** for KYC right now.

---

## Not built yet

| Item | Note |
|---|---|
| Monthly summary email | The notification and email plumbing exists; it needs a monthly job |
| Daily ledger-vs-provider reconciliation report | Transfers are reconciled one by one; there's no daily report yet |
| Error tracking (Sentry) | Errors are in structured logs only |
| International KYC adapter | The interface and region router are in place |
| MFA, push and SMS notifications | |
| CORS allow-list | CORS is open. That's acceptable for a token-based API with no cookies, but should be tightened once the web client's domain is known |
