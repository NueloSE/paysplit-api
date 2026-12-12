// Creates the first admin, or promotes an existing user to admin.
// Usage: ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run seed:admin
// Add ADMIN_RESET_PASSWORD=true to reset the password of an existing admin.
// There is no public way to become an admin; this script is the only one.
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { PASSWORD_RULE } from '../auth/auth.dto';

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD');
  }
  if (!PASSWORD_RULE.test(password)) {
    throw new Error(
      'ADMIN_PASSWORD needs 8-72 characters with upper case, lower case and a number',
    );
  }

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      // The password is only replaced when asked for explicitly, so running the
      // script against an existing user can't silently take over their account.
      if (process.env.ADMIN_RESET_PASSWORD === 'true') {
        await prisma.user.update({
          where: { email },
          data: { role: 'ADMIN', passwordHash: await argon2.hash(password) },
        });
        // Log out every existing session, same as a normal password reset.
        await prisma.authToken.updateMany({
          where: { userId: existing.id, type: 'REFRESH', usedAt: null },
          data: { usedAt: new Date() },
        });
        console.log(`${email} is an admin and the password has been reset`);
        return;
      }
      await prisma.user.update({ where: { email }, data: { role: 'ADMIN' } });
      console.log(`${email} is now an admin (password unchanged)`);
      return;
    }
    await prisma.user.create({
      data: {
        email,
        passwordHash: await argon2.hash(password),
        firstName: process.env.ADMIN_FIRST_NAME ?? 'PaySplit',
        lastName: process.env.ADMIN_LAST_NAME ?? 'Admin',
        role: 'ADMIN',
        emailVerifiedAt: new Date(),
      },
    });
    console.log(`Admin ${email} created`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
