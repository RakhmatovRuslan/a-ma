import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors';
import { mediaUrl } from '../lib/manifest';
import { prisma } from '../lib/prisma';
import { parseYoutubeId } from '../lib/youtube';
import { orgId } from '../middleware/auth';

export const playlistsRouter = Router();

const includeItems = {
  items: { orderBy: { position: 'asc' as const }, include: { media: true } },
};

async function load(req: Parameters<typeof orgId>[0], id: string) {
  const p = await prisma.playlist.findFirst({ where: { id, organizationId: orgId(req) }, include: includeItems });
  if (!p) throw notFound('Плейлист не найден');
  return {
    ...p,
    items: p.items.map((it) => ({ ...it, media: {
        ...it.media,
        url: mediaUrl(req, it.media),
        ...(it.media.type === 'YOUTUBE' ? { youtubeId: parseYoutubeId(it.media.source) } : {}),
      },
    })),
  };
}

playlistsRouter.get('/', async (req, res) => {
  const lists = await prisma.playlist.findMany({
    where: { organizationId: orgId(req) },
    include: { _count: { select: { items: true, schedules: true, defaultFor: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  res.json(lists);
});

playlistsRouter.post('/', async (req, res) => {
  const body = z.object({ name: z.string().min(1).max(120) }).parse(req.body);
  const p = await prisma.playlist.create({ data: { name: body.name, organizationId: orgId(req) } });
  res.status(201).json(await load(req, p.id));
});

playlistsRouter.get('/:id', async (req, res) => {
  res.json(await load(req, req.params.id));
});

playlistsRouter.patch('/:id', async (req, res) => {
  const body = z.object({ name: z.string().min(1).max(120) }).parse(req.body);
  const { count } = await prisma.playlist.updateMany({ where: { id: req.params.id, organizationId: orgId(req) }, data: body });
  if (!count) throw notFound();
  res.json(await load(req, req.params.id));
});

/** Replaces the playlist contents with the given ordered list. */
playlistsRouter.put('/:id/items', async (req, res) => {
  await load(req, req.params.id);
  const items = z
    .array(z.object({ mediaId: z.string(), durationSec: z.number().int().min(1).max(86400).nullable().optional() }))
    .max(500)
    .parse(req.body.items ?? req.body);

  const mediaIds = [...new Set(items.map((i) => i.mediaId))];
  const owned = await prisma.media.count({ where: { id: { in: mediaIds }, organizationId: orgId(req) } });
  if (owned !== mediaIds.length) throw badRequest('Некоторые файлы не найдены');

  await prisma.$transaction([
    prisma.playlistItem.deleteMany({ where: { playlistId: req.params.id } }),
    prisma.playlistItem.createMany({
      data: items.map((it, position) => ({
        playlistId: req.params.id,
        mediaId: it.mediaId,
        durationSec: it.durationSec ?? null,
        position,
      })),
    }),
    // bump updatedAt so lists sort by recent edits
    prisma.playlist.update({ where: { id: req.params.id }, data: { updatedAt: new Date() } }),
  ]);
  res.json(await load(req, req.params.id));
});

playlistsRouter.delete('/:id', async (req, res) => {
  const { count } = await prisma.playlist.deleteMany({ where: { id: req.params.id, organizationId: orgId(req) } });
  if (!count) throw notFound();
  res.status(204).end();
});
