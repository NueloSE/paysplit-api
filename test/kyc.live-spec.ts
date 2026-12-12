// Runs against the REAL Dojah and Flutterwave sandboxes (no fakes).
// npm run test:live -- needs a selfie at LIVE_SELFIE_PATH (default ../selfie.jpg).
import { INestApplication } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import * as request from 'supertest';
import { createTestApp, createUser, deleteUser } from './helpers';

const selfiePath = process.env.LIVE_SELFIE_PATH ?? '../selfie.jpg';

describe('KYC + salary account against real sandboxes', () => {
  let app: INestApplication;
  let userId: string;

  beforeAll(async () => {
    ({ app } = await createTestApp([], { realPayments: true }));
  });

  afterAll(async () => {
    if (userId) await deleteUser(app, userId);
    await app.close();
  });

  (existsSync(selfiePath) ? it : it.skip)(
    'verifies BVN + selfie with Dojah and opens a Flutterwave account',
    async () => {
      const { user, token } = await createUser(app);
      userId = user.id;
      const selfieImage = readFileSync(selfiePath).toString('base64');
      const post = (url: string, body: object) =>
        request(app.getHttpServer())
          .post(url)
          .auth(token, { type: 'bearer' })
          .send(body);

      const step1 = await post('/api/v1/kyc/identity', {
        idType: 'BVN',
        idNumber: '22222222222',
      });
      expect(step1.status).toBe(200);
      expect(step1.body.status).toBe('IN_PROGRESS');

      const step2 = await post('/api/v1/kyc/selfie', {
        idNumber: '22222222222',
        selfieImage,
      });
      expect(step2.status).toBe(200);
      expect(step2.body.status).toBe('APPROVED');

      const account = await request(app.getHttpServer())
        .get('/api/v1/salary-account')
        .auth(token, { type: 'bearer' });
      expect(account.status).toBe(200);
      expect(account.body.accountNumber).toMatch(/^\d{10}$/);
      console.log(
        'Live salary account:',
        account.body.bankName,
        account.body.accountNumber,
      );
    },
  );
});
