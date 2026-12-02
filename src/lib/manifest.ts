import crypto from 'node:crypto';
import type { Request } from 'express';
import { config } from '../config';
import { prisma } from './prisma';
import { parseYoutubeId } from './youtube';

export interface ManifestItem {
  id: string;
  mediaId: string;
  type: 'IMAGE' | 'VIDEO' | 'YOUTUBE' | 'WEB';
  name: string;
  url: string;
  youtubeId?: string;
  /** Seconds. Null for video = play to the end. */
  durationSec: number | null;
  checksum: string | null;
  sizeBytes: number | null;
}

export function baseUrl(req: Request): string {
  return config.publicUrl ?? `${req.protocol}://${req.get('host')}`;
}

export function mediaUrl(req: Request, media: { type: string; source: string }): string {
  if (media.type === 'IMAGE' || media.type === 'VIDEO') return `${baseUrl(req)}/uploads/${media.source}`;
  return media.source;
}

/**
 * Everything a player needs to work offline: screen settings, all playlists it may play,
 * and the schedule rules. `version` changes whenever any of it changes, so devices
 * can poll cheaply with If-None-Match.
 */
export async function buildManifest(req: Request, screenId: string) {
  const screen = await prisma.screen.findUniqueOrThrow({
    where: { id: screenId },
    include: { schedules: { where: { enabled: true } } },
  });

  const playlistIds = new Set<string>();
  if (screen.defaultPlaylistId) playlistIds.add(screen.defaultPlaylistId);
  screen.schedules.forEach((s) => playlistIds.add(s.playlistId));

  const playlists = await prisma.playlist.findMany({
    where: { id: { in: [...playlistIds] } },
    include: { items: { orderBy: { position: 'asc' }, include: { media: true } } },
  });

  const body = {
    paired: Boolean(screen.organizationId),
    screen: {
      id: screen.id,
      name: screen.name,
      orientation: screen.orientation,
    },
    defaultPlaylistId: screen.defaultPlaylistId,
    playlists: playlists.map((p) => ({
      id: p.id,
      name: p.name,
      items: p.items.map<ManifestItem>((it) => ({
        id: it.id,
        mediaId: it.mediaId,
        type: it.media.type,
        name: it.media.name,
        url: mediaUrl(req, it.media),
        ...(it.media.type === 'YOUTUBE' ? { youtubeId: parseYoutubeId(it.media.source) ?? undefined } : {}),
        durationSec: it.durationSec ?? it.media.durationSec ?? (it.media.type === 'VIDEO' ? null : 10),
        checksum: it.media.checksum,
        sizeBytes: it.media.sizeBytes,
      })),
    })),
    schedules: screen.schedules
      .sort((a, b) => b.priority - a.priority)
      .map((s) => ({
        id: s.id,
        name: s.name,
        playlistId: s.playlistId,
        startDate: s.startDate,
        endDate: s.endDate,
        startTime: s.startTime,
        endTime: s.endTime,
        daysOfWeek: s.daysOfWeek,
        priority: s.priority,
        enabled: s.enabled,
      })),
  };

  const version = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex');
  return { version, ...body };
}
