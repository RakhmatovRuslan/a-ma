import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';
import { newDeviceToken, newPairingCode } from '../lib/auth';
import { buildManifest } from '../lib/manifest';
import { prisma } from '../lib/prisma';
import { requireDevice } from '../middleware/auth';

/** API used by the Android player. Auth: `Authorization: Bearer <deviceToken>`. */
export const deviceRouter = Router();

const deviceInfo = z.object({
  deviceModel: z.string().max(200).optional(),
  appVersion: z.string().max(50).optional(),
  resolution: z.string().max(50).optional(),
});

async function issueCode(): Promise<{ code: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + config.pairingCodeTtlMin * 60_000);
  for (let i = 0; i < 10; i++) {
    const code = newPairingCode();
    const taken = await prisma.screen.findUnique({ where: { pairingCode: code } });
    if (!taken || (taken.pairingExpiresAt && taken.pairingExpiresAt < new Date())) {
      if (taken) await prisma.screen.update({ where: { id: taken.id }, data: { pairingCode: null } });
      return { code, expiresAt };
    }
  }
  throw new Error('Could not allocate pairing code');
}

/** First launch: the device gets its permanent token and a pairing code to show on screen. */
deviceRouter.post('/register', async (req, res) => {
  const info = deviceInfo.parse(req.body ?? {});
  const { code, expiresAt } = await issueCode();
  const screen = await prisma.screen.create({
    data: {
      deviceToken: newDeviceToken(),
      pairingCode: code,
      pairingExpiresAt: expiresAt,
      ipAddress: req.ip,
      ...info,
    },
  });
  res.status(201).json({
    screenId: screen.id,
    deviceToken: screen.deviceToken,
    pairingCode: code,
    pairingExpiresAt: expiresAt,
  });
});

/** Current pairing state. Issues a fresh code when the old one has expired (or after unpairing). */
deviceRouter.post('/pairing-code', requireDevice, async (req, res) => {
  const screen = await prisma.screen.findUniqueOrThrow({ where: { id: req.screenId } });
  if (screen.organizationId) return res.json({ paired: true });
  if (screen.pairingCode && screen.pairingExpiresAt && screen.pairingExpiresAt > new Date()) {
    return res.json({ paired: false, pairingCode: screen.pairingCode, pairingExpiresAt: screen.pairingExpiresAt });
  }
  const { code, expiresAt } = await issueCode();
  await prisma.screen.update({ where: { id: screen.id }, data: { pairingCode: code, pairingExpiresAt: expiresAt } });
  res.json({ paired: false, pairingCode: code, pairingExpiresAt: expiresAt });
});

/** Full content manifest. Supports If-None-Match for cheap polling. */
deviceRouter.get('/manifest', requireDevice, async (req, res) => {
  const manifest = await buildManifest(req, req.screenId!);
  const etag = `"${manifest.version}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'no-cache');
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  res.json({ ...manifest, serverTime: new Date().toISOString() });
});

deviceRouter.post('/heartbeat', requireDevice, async (req, res) => {
  const body = deviceInfo.extend({ currentItem: z.string().max(300).nullable().optional() }).parse(req.body ?? {});
  const screen = await prisma.screen.update({
    where: { id: req.screenId },
    data: { ...body, lastSeenAt: new Date(), ipAddress: req.ip },
    select: { organizationId: true },
  });
  res.json({ ok: true, paired: Boolean(screen.organizationId), serverTime: new Date().toISOString() });
});
