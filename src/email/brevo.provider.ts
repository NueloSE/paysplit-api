import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailMessage, EmailProvider } from './email.provider';

// Sends through Brevo's HTTP API. We use HTTP rather than SMTP because
// Render's free tier blocks outbound SMTP ports.
@Injectable()
export class BrevoEmailProvider implements EmailProvider {
  private readonly logger = new Logger(BrevoEmailProvider.name);

  constructor(private readonly config: ConfigService) {}

  async send(message: EmailMessage): Promise<void> {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': this.config.get<string>('BREVO_API_KEY')!,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: this.config.get('EMAIL_FROM_NAME'),
          email: this.config.get('EMAIL_FROM'),
        },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
      // Brevo has no idempotency header. Duplicates are prevented before we
      // get here: notifications are stored once per dedupe key.
    });

    if (!res.ok) {
      const body = await res.text();
      this.logger.error(
        `Brevo rejected email "${message.subject}": ${res.status} ${body}`,
      );
      throw new Error(`Email send failed with status ${res.status}`);
    }
  }
}
