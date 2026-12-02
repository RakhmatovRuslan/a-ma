import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { hashPassword, signToken, verifyPassword } from '../lib/auth';
import { HttpError } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { requireUser } from '../middleware/auth';

export const authRouter = Router();

const publicUser = (u: { id: string; email: string; name: string; role: string; organizationId: string }) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  organizationId: u.organizationId,
});

/** Creates a new organization with its owner account. */
authRouter.post('/register', async (req, res) => {
  if (!config.allowRegistration) throw new HttpError(403, 'Registration is disabled');
  const body = z
    .object({
      organization: z.string().min(1).max(120),
      name: z.string().min(1).max(120),
      email: z.string().email().toLowerCase(),
      password: z.string().min(8).max(200),
    })
    .parse(req.body);

  if (await prisma.user.findUnique({ where: { email: body.email } })) {
    throw new HttpError(409, 'Email already registered');
  }
  const org = await prisma.organization.create({
    data: {
      name: body.organization,
      users: {
        create: { email: body.email, name: body.name, role: 'OWNER', passwordHash: await hashPassword(body.password) },
      },
    },
    include: { users: true },
  });
  const user = org.users[0];
  res.status(201).json({
    token: signToken({ sub: user.id, org: org.id, role: user.role }),
    user: publicUser(user),
    organization: { id: org.id, name: org.name },
  });
});

authRouter.post('/login', async (req, res) => {
  const body = z.object({ email: z.string().email().toLowerCase(), password: z.string() }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email }, include: { organization: true } });
  if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
    throw new HttpError(401, 'Неверный email или пароль');
  }
  res.json({
    token: signToken({ sub: user.id, org: user.organizationId, role: user.role }),
    user: publicUser(user),
    organization: { id: user.organization.id, name: user.organization.name },
  });
});

authRouter.get('/me', requireUser, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.sub }, include: { organization: true } });
  res.json({ user: publicUser(user), organization: { id: user.organization.id, name: user.organization.name } });
});
