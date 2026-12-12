import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { createTestApp, uniqueEmail } from './helpers';

describe('Rate limiting (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.TEST_RATE_LIMIT = 'on';
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.TEST_RATE_LIMIT;
    await app.close();
  });

  it('blocks the 6th login attempt within a minute', async () => {
    const body = { email: uniqueEmail('ratelimit'), password: 'Wr0ngPass' };
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send(body)
        .expect(401);
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send(body)
      .expect(429);
  });
});
