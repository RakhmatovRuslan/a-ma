import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config';
import { badRequest, notFound } from '../lib/errors';
import { mediaUrl } from '../lib/manifest';
import { prisma } from '../lib/prisma';
import { parseYoutubeId } from '../lib/youtube';
import { orgId } from '../middleware/auth';

export const mediaRouter = Router();

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const dir = path.join(config.uploadDir, orgId(req));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.\w]/g, '');
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) cb(null, true);
    else cb(badRequest('Поддерживаются только изображения и видео'));
  },
});

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

const present = (req: Parameters<typeof mediaUrl>[0], m: { type: string; source: string }) => ({
  ...m,
  url: mediaUrl(req, m),
  ...(m.type === 'YOUTUBE' ? { youtubeId: parseYoutubeId(m.source) } : {}),
});

mediaRouter.get('/', async (req, res) => {
  const type = z.enum(['IMAGE', 'VIDEO', 'YOUTUBE', 'WEB']).optional().parse(req.query.type || undefined);
  const items = await prisma.media.findMany({
    where: { organizationId: orgId(req), ...(type ? { type } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  res.json(items.map((m) => present(req, m)));
});

/** Upload one or more images/videos (multipart field "files"). */
mediaRouter.post('/upload', upload.array('files', 20), async (req, res) => {
  const files = (req.files as Express.Multer.File[]) ?? [];
  if (files.length === 0) throw badRequest('Файл не выбран');
  const durationSec = req.body.durationSec ? Number(req.body.durationSec) : undefined;

  const created = [];
  for (const f of files) {
    const isVideo = f.mimetype.startsWith('video/');
    created.push(
      await prisma.media.create({
        data: {
          organizationId: orgId(req),
          type: isVideo ? 'VIDEO' : 'IMAGE',
          name: Buffer.from(f.originalname, 'latin1').toString('utf8'),
          source: path.relative(config.uploadDir, f.path).split(path.sep).join('/'),
          mimeType: f.mimetype,
          sizeBytes: f.size,
          checksum: await sha256(f.path),
          durationSec: isVideo ? null : (durationSec ?? 10),
        },
      }),
    );
  }
  res.status(201).json(created.map((m) => present(req, m)));
});

/** Add a YouTube video or a web page by URL. */
mediaRouter.post('/link', async (req, res) => {
  const body = z
    .object({
      type: z.enum(['YOUTUBE', 'WEB']),
      url: z.string().url(),
      name: z.string().min(1).max(200).optional(),
      durationSec: z.number().int().min(1).max(86400).optional(),
    })
    .parse(req.body);
  if (body.type === 'YOUTUBE' && !parseYoutubeId(body.url)) throw badRequest('Некорректная ссылка YouTube');
  const media = await prisma.media.create({
    data: {
      organizationId: orgId(req),
      type: body.type,
      name: body.name ?? body.url,
      source: body.url,
      durationSec: body.durationSec ?? (body.type === 'YOUTUBE' ? 60 : 30),
    },
  });
  res.status(201).json(present(req, media));
});

mediaRouter.patch('/:id', async (req, res) => {
  const body = z
    .object({
      name: z.string().min(1).max(200).optional(),
      durationSec: z.number().int().min(1).max(86400).nullable().optional(),
    })
    .parse(req.body);
  const { count } = await prisma.media.updateMany({ where: { id: req.params.id, organizationId: orgId(req) }, data: body });
  if (!count) throw notFound();
  const media = await prisma.media.findUniqueOrThrow({ where: { id: req.params.id } });
  res.json(present(req, media));
});

mediaRouter.delete('/:id', async (req, res) => {
  const media = await prisma.media.findFirst({ where: { id: req.params.id, organizationId: orgId(req) } });
  if (!media) throw notFound();
  await prisma.media.delete({ where: { id: media.id } });
  if (media.type === 'IMAGE' || media.type === 'VIDEO') {
    fs.promises.unlink(path.join(config.uploadDir, media.source)).catch(() => undefined);
  }
  res.status(204).end();
});
