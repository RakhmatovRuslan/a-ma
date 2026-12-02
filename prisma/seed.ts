import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const email = process.env.SEED_EMAIL ?? 'admin@smartcast.local';
  const password = process.env.SEED_PASSWORD ?? 'smartcast123';
  if (await prisma.user.findUnique({ where: { email } })) {
    console.log(`User ${email} already exists`);
    return;
  }
  await prisma.organization.create({
    data: {
      name: 'SmartCast Demo',
      users: { create: { email, name: 'Admin', role: 'OWNER', passwordHash: await bcrypt.hash(password, 10) } },
    },
  });
  console.log(`Created ${email} / ${password}`);
}

main().finally(() => prisma.$disconnect());
