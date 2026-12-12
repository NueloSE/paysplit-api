import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EMAIL_PROVIDER, EmailProvider } from '../email/email.provider';
import { PrismaService } from '../prisma/prisma.service';

export type NotifyInput = {
  userId: string;
  type: string; // e.g. "split.completed", "transfer.failed", "kyc.approved"
  title: string;
  body: string;
  // One notification per key. Retried webhooks/jobs can call notify() again safely.
  dedupeKey: string;
  email?: boolean;
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  async notify(input: NotifyInput) {
    try {
      await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          dedupeKey: input.dedupeKey,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return; // already sent for this event
      }
      throw err;
    }

    if (input.email === false) return;

    const user = await this.prisma.user.findUnique({
      where: { id: input.userId },
    });
    if (!user) return;

    // Email is best effort: a failed email must never undo a money operation.
    try {
      await this.email.send({
        to: user.email,
        subject: `PaySplit: ${input.title}`,
        text: `Hi ${user.firstName},\n\n${input.body}\n\nPaySplit`,
        html: `<p>Hi ${escapeHtml(user.firstName)},</p><p>${escapeHtml(input.body)}</p><p>PaySplit</p>`,
        idempotencyKey: input.dedupeKey,
      });
    } catch (err) {
      this.logger.warn(
        `Email for ${input.type} not sent: ${(err as Error).message}`,
      );
    }
  }

  list(userId: string, take = 20, cursor?: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
  }

  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
