import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { EMAIL_PROVIDER, EmailMessage, EmailProvider } from '../src/email/email.provider';

// Records emails instead of sending them, so tests can read tokens from them.
export class FakeEmailProvider implements EmailProvider {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.sent.push(message);
  }
  lastTo(email: string, subjectContains = '') {
    return [...this.sent].reverse().find((m) => m.to === email && m.subject.includes(subjectContains));
  }
  tokenFrom(message?: EmailMessage) {
    return message?.text.match(/token=([a-f0-9]{64})/)?.[1];
  }
}

export async function createTestApp(overrides: { provide: unknown; useValue: unknown }[] = []) {
  const email = new FakeEmailProvider();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(email);
  for (const o of overrides) builder = builder.overrideProvider(o.provide).useValue(o.useValue);

  const moduleRef = await builder.compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'docs'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
  return { app, email, moduleRef };
}

export const uniqueEmail = (tag: string) =>
  `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
