import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, WebhookEvent } from '@prisma/client';
import { FlutterwaveProvider } from '../payments/flutterwave.provider';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';
import { SalaryService } from './salary.service';
import { TransfersService } from './transfers.service';

export type FlutterwaveEvent = {
  event?: string;
  'event.type'?: string;
  data?: { id?: number | string; status?: string; reference?: string };
};

// After this many failed attempts an event is left for a person to look at.
export const MAX_WEBHOOK_ATTEMPTS = 5;

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly salary: SalaryService,
    private readonly transfers: TransfersService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  // Saves the event once per key, then processes it.
  async receive(body: FlutterwaveEvent) {
    const type = body.event ?? body['event.type'] ?? 'unknown';
    const id = body.data?.id;
    if (id === undefined) return { received: true };

    // A transfer can send several events (e.g. pending then successful), so
    // the status is part of the key. A charge only completes once.
    const eventKey =
      type === 'transfer.completed'
        ? `transfer:${id}:${body.data?.status}`
        : `charge:${id}`;

    let event: WebhookEvent;
    try {
      event = await this.prisma.webhookEvent.create({
        data: {
          provider: 'flutterwave',
          eventKey,
          eventType: type,
          payload: body as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      if (!(
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ))
        throw err;
      event = await this.prisma.webhookEvent.findUniqueOrThrow({
        where: { provider_eventKey: { provider: 'flutterwave', eventKey } },
      });
      if (event.processedAt) return { received: true, duplicate: true };
      // Saved before but never finished: try again now.
    }

    await this.process(event);
    return { received: true };
  }

  // Never throws: a failure is stored on the event for the retry job.
  async process(event: WebhookEvent) {
    const body = event.payload as FlutterwaveEvent;
    try {
      if (event.eventType === 'charge.completed') {
        await this.salary.handlePayIn(String(body.data!.id));
      } else if (event.eventType === 'transfer.completed') {
        await this.handleTransfer(body);
      }
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          processedAt: new Date(),
          error: null,
          attempts: { increment: 1 },
        },
      });
      return true;
    } catch (err) {
      this.logger.error(
        `Webhook ${event.eventKey} failed: ${(err as Error).message}`,
      );
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: { error: (err as Error).message, attempts: { increment: 1 } },
      });
      return false;
    }
  }

  private async handleTransfer(body: FlutterwaveEvent) {
    const reference = FlutterwaveProvider.ourReference(
      body.data?.reference ?? '',
    );
    const transfer = await this.prisma.transfer.findUnique({
      where: { reference },
    });
    if (!transfer) {
      this.logger.warn(`Transfer webhook for unknown reference ${reference}`);
      return;
    }
    // Ask Flutterwave for the real status rather than trusting the body.
    const result = await this.payments.getTransfer(String(body.data!.id));
    await this.transfers.applyResult(transfer.id, result);
  }
}
