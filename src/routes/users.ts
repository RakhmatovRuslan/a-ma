import { Router } from 'express';
import { z } from 'zod';
import { hashPassword } from '../lib/auth';
import { badRequest, HttpError } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { orgId, requireRole } from '../middleware/auth';

export const usersRouter = Router();

const select = { id: true, email: true, name: true, role: true, createdAt: true };

usersRouter.get('/', async (req, res) => {
  res.json(await prisma.user.findMany({ where: { organizationId: orgId(req) }, select, orderBy: { createdAt: 'asc' } }));
});

usersRouter.post('/', requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const body = z
    .object({
      email: z.string().email().toLowerCase(),
      name: z.string().min(1),
      password: z.string().min(8),
      role: z.enum(['ADMIN', 'EDITOR']).default('EDITOR'),
    })
    .parse(req.body);
  if (await prisma.user.findUnique({ where: { email: body.email } })) throw new HttpError(409, 'Email already registered');
  const user = await prisma.user.create({
    data: {
      email: body.email,
      name: body.name,
      role: body.role,
      passwordHash: await hashPassword(body.password),
      organizationId: orgId(req),
    },
    select,
  });
  res.status(201).json(user);
});

usersRouter.delete('/:id', requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const id = String(req.params.id);
  if (id === req.user!.sub) throw badRequest('Нельзя удалить самого себя');
  const { count } = await prisma.user.deleteMany({
    where: { id, organizationId: orgId(req), role: { not: 'OWNER' } },
  });
  if (!count) throw new HttpError(404, 'Not found');
  res.status(204).end();
});
