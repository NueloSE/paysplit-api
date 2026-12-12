import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, FakeEmailProvider, uniqueEmail } from './helpers';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let email: FakeEmailProvider;
  let prisma: PrismaService;
  const userEmail = uniqueEmail('auth');
  const linkUserEmail = uniqueEmail('authlink');
  const password = 'Str0ngPass';

  beforeAll(async () => {
    ({ app, email } = await createTestApp());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [userEmail, linkUserEmail] } },
    });
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('rejects a weak password', async () => {
    await http()
      .post('/api/v1/auth/signup')
      .send({
        firstName: 'Ada',
        lastName: 'Okafor',
        email: userEmail,
        password: 'weak',
        confirmPassword: 'weak',
      })
      .expect(400);
  });

  it('signs up, verifies email, logs in and refreshes', async () => {
    await http()
      .post('/api/v1/auth/signup')
      .send({
        firstName: 'Ada',
        lastName: 'Okafor',
        email: userEmail,
        password,
        confirmPassword: password,
      })
      .expect(201);

    // Logged in but not verified: /me works, other routes are blocked.
    const first = await http()
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password })
      .expect(200);
    await http()
      .get('/api/v1/me')
      .auth(first.body.accessToken, { type: 'bearer' })
      .expect(200);
    const blocked = await http()
      .get('/api/v1/notifications')
      .auth(first.body.accessToken, { type: 'bearer' })
      .expect(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');

    const token = email.tokenFrom(email.lastTo(userEmail, 'Verify'));
    expect(token).toBeDefined();
    await http().post('/api/v1/auth/verify-email').send({ token }).expect(200);
    // A verification link only works once.
    await http().post('/api/v1/auth/verify-email').send({ token }).expect(400);

    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password })
      .expect(200);
    await http()
      .get('/api/v1/notifications')
      .auth(login.body.accessToken, { type: 'bearer' })
      .expect(200);

    const refreshed = await http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    expect(refreshed.body.refreshToken).not.toBe(login.body.refreshToken);

    // Reusing the old refresh token signs the user out everywhere.
    await http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(401);
    await http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(401);
  });

  it('gives the same answer for a duplicate signup', async () => {
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({
        firstName: 'Ada',
        lastName: 'Okafor',
        email: userEmail,
        password,
        confirmPassword: password,
      })
      .expect(201);
    expect(res.body.message).toMatch(/Check your email/);
  });

  it('rejects a wrong password and protected routes without a token', async () => {
    await http()
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: 'Wr0ngPass' })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('nobody'), password })
      .expect(401);
    await http().get('/api/v1/me').expect(401);
  });

  it('resets the password with a one-time token', async () => {
    await http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: userEmail })
      .expect(200);
    const token = email.tokenFrom(email.lastTo(userEmail, 'Reset'));
    const newPassword = 'N3wPassword';

    await http()
      .post('/api/v1/auth/reset-password')
      .send({ token, password: newPassword, confirmPassword: newPassword })
      .expect(200);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password })
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: newPassword })
      .expect(200);
  });

  it('verifies and resets the password straight from the email links', async () => {
    // The path of the link in an email, e.g. /api/v1/auth/verify-email?token=...
    const linkPath = (text?: string) => {
      const url = text?.match(/https?:\/\/\S+token=[a-f0-9]{64}/)?.[0];
      return url ? new URL(url).pathname + new URL(url).search : '';
    };

    await http()
      .post('/api/v1/auth/signup')
      .send({
        firstName: 'Link',
        lastName: 'Tester',
        email: linkUserEmail,
        password,
        confirmPassword: password,
      })
      .expect(201);
    const verifyLink = linkPath(email.lastTo(linkUserEmail, 'Verify')?.text);
    expect(verifyLink).toMatch(/^\/api\/v1\/auth\/verify-email\?token=/);

    const verified = await http().get(verifyLink).expect(200);
    expect(verified.headers['content-type']).toContain('text/html');
    expect(verified.text).toContain('Email verified');
    // A used link shows an error page instead of verifying twice.
    const reused = await http().get(verifyLink).expect(400);
    expect(reused.text).toContain('Link not valid');

    await http()
      .post('/api/v1/auth/forgot-password')
      .send({ email: linkUserEmail })
      .expect(200);
    const resetLink = linkPath(email.lastTo(linkUserEmail, 'Reset')?.text);
    const form = await http().get(resetLink).expect(200);
    expect(form.text).toContain('<form method="post"');

    // Opening the link alone must not change anything.
    await http()
      .post('/api/v1/auth/login')
      .send({ email: linkUserEmail, password })
      .expect(200);

    // Submitting the form posts url-encoded fields, not JSON.
    const token = email.tokenFrom(email.lastTo(linkUserEmail, 'Reset'));
    const newPassword = 'L1nkPassword';
    await http()
      .post('/api/v1/auth/reset-password')
      .type('form')
      .send({ token, password: newPassword, confirmPassword: newPassword })
      .expect(200);
    await http()
      .post('/api/v1/auth/login')
      .send({ email: linkUserEmail, password: newPassword })
      .expect(200);

    await http().get('/api/v1/auth/reset-password?token=nope').expect(400);
  });
});
