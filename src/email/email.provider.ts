export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  // Same key = same email. Stops duplicates when a job or webhook is retried.
  idempotencyKey: string;
};

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
