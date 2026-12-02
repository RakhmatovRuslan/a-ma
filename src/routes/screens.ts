import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { badRequest, notFound } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { localNow, resolveActivePlaylist } from '../lib/schedule';
import { orgId } from '../middleware/auth';

export const screensRouter = Router();

const orientation = z.enum(['LANDSCAPE', 'PORTRAIT', 'LANDSCAPE_FLIPPED', 'PORTRAIT_FLIPPED']);

const withStatus = <T extends { lastSeenAt: Date | null; deviceToken?: string; pairingCode?: string | null }>(s: T) => {
  const { deviceToken: _t, pairingCode: _c, ...rest } = s;
  return {
    ...rest,
    online: Boolean(s.lastSeenAt && Date.now() - s.lastSeenAt.getTime() < config.onlineWindowSec * 1000),
  };
};

async function findOwned(req: Parameters<typeof orgId>[0], id: string) {
  const screen = await prisma.screen.findFirst({
    where: { id, organizationId: orgId(req) },
    include: { defaultPlaylist: { select: { id: true, name: true } } },
  });
  if (!screen) throw notFound('Экран не найден');
  return screen;
}

screensRouter.get('/', async (req, res) => {
  const screens = await prisma.screen.findMany({
    where: { organizationId: orgId(req) },
    include: { defaultPlaylist: { select: { id: true, name: true } }, _count: { select: { schedules: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json(screens.map(withStatus));
});

/** Adds a device to the organization using the code shown on its screen. */
screensRouter.post('/pair', async (req, res) => {
  const body = z
    .object({
      code: z.string().regex(/^\d{6}$/, 'Код должен состоять из 6 цифр'),
      name: z.string().min(1).max(120),
      location: z.string().max(200).optional(),
      orientation: orientation.optional(),
      defaultPlaylistId: z.string().nullable().optional(),
    })
    .parse(req.body);

  const screen = await prisma.screen.findUnique({ where: { pairingCode: body.code } });
  if (!screen || screen.organizationId || !screen.pairingExpiresAt || screen.pairingExpiresAt < new Date()) {
    throw badRequest('Код не найден или устарел. Проверьте код на экране устройства.');
  }
  if (body.defaultPlaylistId) await assertPlaylist(orgId(req), body.defaultPlaylistId);

  const updated = await prisma.screen.update({
    where: { id: screen.id },
    data: {
      organizationId: orgId(req),
      name: body.name,
      location: body.location,
      orientation: body.orientation ?? screen.orientation,
      defaultPlaylistId: body.defaultPlaylistId ?? null,
      pairingCode: null,
      pairingExpiresAt: null,
      pairedAt: new Date(),
    },
    include: { defaultPlaylist: { select: { id: true, name: true } } },
  });
  res.status(201).json(withStatus(updated));
});

screensRouter.get('/:id', async (req, res) => {
  res.json(withStatus(await findOwned(req, req.params.id)));
});

screensRouter.patch('/:id', async (req, res) => {
  await findOwned(req, req.params.id);
  const body = z
    .object({
      name: z.string().min(1).max(120).optional(),
      location: z.string().max(200).nullable().optional(),
      orientation: orientation.optional(),
      defaultPlaylistId: z.string().nullable().optional(),
    })
    .parse(req.body);
  if (body.defaultPlaylistId) await assertPlaylist(orgId(req), body.defaultPlaylistId);
  const updated = await prisma.screen.update({
    where: { id: req.params.id },
    data: body,
    include: { defaultPlaylist: { select: { id: true, name: true } } },
  });
  res.json(withStatus(updated));
});

/** Unpairs the device. It will show a new pairing code on its next sync. */
screensRouter.delete('/:id', async (req, res) => {
  await findOwned(req, req.params.id);
  await prisma.$transaction([
    prisma.schedule.deleteMany({ where: { screenId: req.params.id } }),
    prisma.screen.update({
      where: { id: req.params.id },
      data: { organizationId: null, defaultPlaylistId: null, pairedAt: null, name: 'Новый экран', location: null },
    }),
  ]);
  res.status(204).end();
});

/** What the screen should be playing right now (in the given time zone). */
screensRouter.get('/:id/now', async (req, res) => {
  const screen = await findOwned(req, req.params.id);
  const tz = typeof req.query.tz === 'string' ? req.query.tz : 'Asia/Tashkent';
  const schedules = await prisma.schedule.findMany({ where: { screenId: screen.id } });
  const result = resolveActivePlaylist(schedules, screen.defaultPlaylistId, localNow(new Date(), tz));
  const playlist = result.playlistId
    ? await prisma.playlist.findUnique({ where: { id: result.playlistId }, select: { id: true, name: true } })
    : null;
  res.json({ playlist, scheduleId: result.scheduleId, currentItem: screen.currentItem });
});

async function assertPlaylist(organizationId: string, id: string) {
  const p = await prisma.playlist.findFirst({ where: { id, organizationId } });
  if (!p) throw badRequest('Плейлист не найден');
}
