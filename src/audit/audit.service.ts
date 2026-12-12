import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type AuditEntry = {
  action: string; // e.g. "auth.login", "rule.update", "payout.initiated"
  actorId?: string | null;
  entityType?: string;
  entityId?: string;
  ip?: string;
  metadata?: Prisma.InputJsonValue;
};

// Who did what and when, for sensitive actions. Never put secrets or full
// identity numbers in metadata.
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(
    entry: AuditEntry,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    await db.auditLog.create({
      data: {
        action: entry.action,
        actorId: entry.actorId ?? null,
        entityType: entry.entityType,
        entityId: entry.entityId,
        ip: entry.ip,
        metadata: entry.metadata,
      },
    });
  }
}
