import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DojahProvider } from '../src/kyc/dojah.provider';
import { VerificationProvider } from '../src/kyc/verification.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, deleteUser } from './helpers';

// Controllable stand-in for Dojah.
const fakeDojah: VerificationProvider & { face: number; live: number } = {
  name: 'fake-dojah',
  face: 99,
  live: 98,
  async lookupIdentity(_type, idNumber) {
    return idNumber === '00000000000'
      ? { found: false }
      : { found: true, firstName: 'TEST', lastName: 'USER' };
  },
  async matchSelfie() {
    return { match: this.face >= 50, confidence: this.face };
  },
  async checkLiveness() {
    return { live: this.live >= 50, probability: this.live };
  },
};

const SELFIE = Buffer.from('not-really-an-image').toString('base64');

describe('KYC (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const users: string[] = [];

  beforeAll(async () => {
    ({ app } = await createTestApp([
      { provide: DojahProvider, useValue: fakeDojah },
    ]));
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    for (const id of users) await deleteUser(app, id);
    await app.close();
  });

  async function newUser() {
    const u = await createUser(app);
    users.push(u.user.id);
    return u;
  }

  const post = (token: string, url: string, body: object) =>
    request(app.getHttpServer())
      .post(url)
      .auth(token, { type: 'bearer' })
      .send(body);

  beforeEach(() => {
    fakeDojah.face = 99;
    fakeDojah.live = 98;
  });

  it('approves BVN + selfie, creates the salary account and stores no full ID', async () => {
    const { user, token } = await newUser();

    const step1 = await post(token, '/api/v1/kyc/identity', {
      idType: 'BVN',
      idNumber: '22222222222',
    }).expect(200);
    expect(step1.body.status).toBe('IN_PROGRESS');
    expect(step1.body.idNumberMasked).toBe('*******2222');

    const step2 = await post(token, '/api/v1/kyc/selfie', {
      idNumber: '22222222222',
      selfieImage: SELFIE,
    }).expect(200);
    expect(step2.body.status).toBe('APPROVED');

    const account = await request(app.getHttpServer())
      .get('/api/v1/salary-account')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(account.body.accountNumber).toBe('0067100155');
    expect(account.body.availableBalanceKobo).toBe(0);

    const check = await prisma.kycCheck.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(JSON.stringify(check)).not.toContain('22222222222');
  });

  it('asks for a retry on a poor selfie, then rejects after 3 failures', async () => {
    const { token } = await newUser();
    await post(token, '/api/v1/kyc/identity', {
      idType: 'NIN',
      idNumber: '70123456789',
    }).expect(200);

    fakeDojah.face = 20;
    const first = await post(token, '/api/v1/kyc/selfie', {
      idNumber: '70123456789',
      selfieImage: SELFIE,
    }).expect(200);
    expect(first.body.status).toBe('ACTION_REQUIRED');
    expect(first.body.reason).toMatch(/did not match/);

    await post(token, '/api/v1/kyc/selfie', {
      idNumber: '70123456789',
      selfieImage: SELFIE,
    }).expect(200);
    const third = await post(token, '/api/v1/kyc/selfie', {
      idNumber: '70123456789',
      selfieImage: SELFIE,
    }).expect(200);
    expect(third.body.status).toBe('REJECTED');

    await post(token, '/api/v1/kyc/selfie', {
      idNumber: '70123456789',
      selfieImage: SELFIE,
    }).expect(400);
  });

  it('flags an ID that is not found and refuses a selfie for it', async () => {
    const { token } = await newUser();
    const res = await post(token, '/api/v1/kyc/identity', {
      idType: 'BVN',
      idNumber: '00000000000',
    }).expect(200);
    expect(res.body.status).toBe('ACTION_REQUIRED');
    await post(token, '/api/v1/kyc/selfie', {
      idNumber: '00000000000',
      selfieImage: SELFIE,
    }).expect(400);
  });

  it('refuses a selfie with a different ID number than step 1', async () => {
    const { token } = await newUser();
    await post(token, '/api/v1/kyc/identity', {
      idType: 'BVN',
      idNumber: '22222222222',
    }).expect(200);
    await post(token, '/api/v1/kyc/selfie', {
      idNumber: '33333333333',
      selfieImage: SELFIE,
    }).expect(400);
  });

  it('requires a phone and country before starting', async () => {
    const { user, token } = await newUser();
    await prisma.user.update({ where: { id: user.id }, data: { phone: null } });
    await post(token, '/api/v1/kyc/identity', {
      idType: 'BVN',
      idNumber: '22222222222',
    }).expect(400);
  });
});
