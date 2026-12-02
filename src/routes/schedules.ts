import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { orgId } from '../middleware/auth';

export const schedulesRouter = Router();

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Формат времени HH:mm');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Формат даты YYYY-MM-DD');

const fields = {
  name: z.string().min(1).max(120),
  screenId: z.string(),
  playlistId: z.string(),
  startDate: date.nullable().optional(),
  endDate: date.nullable().optional(),
  startTime: time.optional(),
  endTime: time.optional(),
  daysOfWeek: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  priority: z.number().int().min(0).max(100).optional(),
  enabled: z.boolean().optional(),
};

const include = {
  screen: { select: { id: true, name: true } },
  playlist: { select: { id: true, name: true } },
};

async function assertRefs(organizationId: string, screenId?: string, playlistId?: string) {
  if (screenId && !(await prisma.screen.findFirst({ where: { id: screenId, organizationId } }))) {
    throw badRequest('Экран не найден');
  }
  if (playlistId && !(await prisma.playlist.findFirst({ where: { id: playlistId, organizationId } }))) {
    throw badRequest('Плейлист не найден');
  }
}

function assertDates(s: { startDate?: string | null; endDate?: string | null }) {
  if (s.startDate && s.endDate && s.endDate < s.startDate) throw badRequest('Дата окончания раньше даты начала');
}

schedulesRouter.get('/', async (req, res) => {
  const screenId = typeof req.query.screenId === 'string' ? req.query.screenId : undefined;
  res.json(
    await prisma.schedule.findMany({
      where: { organizationId: orgId(req), ...(screenId ? { screenId } : {}) },
      include,
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    }),
  );
});

schedulesRouter.post('/', async (req, res) => {
  const body = z.object(fields).parse(req.body);
  assertDates(body);
  await assertRefs(orgId(req), body.screenId, body.playlistId);
  const s = await prisma.schedule.create({ data: { ...body, organizationId: orgId(req) }, include });
  res.status(201).json(s);
});

schedulesRouter.patch('/:id', async (req, res) => {
  const existing = await prisma.schedule.findFirst({ where: { id: req.params.id, organizationId: orgId(req) } });
  if (!existing) throw notFound();
  const body = z.object(fields).partial().parse(req.body);
  assertDates({ ...existing, ...body });
  await assertRefs(orgId(req), body.screenId, body.playlistId);
  res.json(await prisma.schedule.update({ where: { id: existing.id }, data: body, include }));
});

schedulesRouter.delete('/:id', async (req, res) => {
  const { count } = await prisma.schedule.deleteMany({ where: { id: req.params.id, organizationId: orgId(req) } });
  if (!count) throw notFound();
  res.status(204).end();
});
