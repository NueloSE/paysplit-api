import './common/bigint-json';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AccountsModule } from './accounts/accounts.module';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BeneficiariesModule } from './beneficiaries/beneficiaries.module';
import { JwtAuthGuard, RolesGuard } from './common/auth.guards';
import { validateEnv } from './config/env';
import { DashboardModule } from './dashboard/dashboard.module';
import { EmailModule } from './email/email.module';
import { HealthController } from './health/health.controller';
import { JobsModule } from './jobs/jobs.module';
import { KycModule } from './kyc/kyc.module';
import { LedgerModule } from './ledger/ledger.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { RulesModule } from './rules/rules.module';
import { TransactionsModule } from './transactions/transactions.module';
import { SplitsModule } from './splits/splits.module';
import { UsersModule } from './users/users.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        transport:
          process.env.NODE_ENV === 'production'
            ? undefined
            : { target: 'pino-pretty' },
        // Render checks /health every few seconds; don't log those.
        autoLogging: { ignore: (req) => req.url === '/health' },
        // Email links carry one-time tokens in the URL. Keep them out of logs.
        serializers: {
          req: (req: { url?: string }) => {
            req.url = req.url?.replace(/token=[^&]*/g, 'token=[REDACTED]');
            return req;
          },
        },
        // Never write credentials or identity data to the logs.
        redact: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["verif-hash"]',
          'req.body.password',
          'req.body.confirmPassword',
          'req.body.bvn',
          'req.body.nin',
          'req.body.selfieImage',
          'req.body.accountNumber',
        ],
      },
    }),
    // Default limit for every route; stricter limits are set per route.
    // Switched off in automated tests unless a test turns it back on.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 100 }],
      skipIf: () =>
        process.env.NODE_ENV === 'test' && process.env.TEST_RATE_LIMIT !== 'on',
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    EmailModule,
    NotificationsModule,
    LedgerModule,
    PaymentsModule,
    AuthModule,
    UsersModule,
    WalletsModule,
    BeneficiariesModule,
    RulesModule,
    AccountsModule,
    KycModule,
    SplitsModule,
    JobsModule,
    TransactionsModule,
    DashboardModule,
    AdminModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: rate limit, then authenticate, then check roles.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
