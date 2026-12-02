import fs from 'node:fs';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config';
import { requireUser } from './middleware/auth';
import { errorHandler } from './middleware/error';
import { authRouter } from './routes/auth';
import { deviceRouter } from './routes/device';
import { mediaRouter } from './routes/media';
import { playlistsRouter } from './routes/playlists';
import { schedulesRouter } from './routes/schedules';
import { screensRouter } from './routes/screens';
import { usersRouter } from './routes/users';

export function createApp() {
  fs.mkdirSync(config.uploadDir, { recursive: true });

  const app = express();
  app.set('trust proxy', true);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: config.corsOrigins.includes('*') ? true : config.corsOrigins }));
  app.use(express.json({ limit: '2mb' }));
  if (process.env.NODE_ENV !== 'test') app.use(morgan('tiny'));

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Media files. express.static supports Range requests, which video players need.
  app.use('/uploads', express.static(config.uploadDir, { maxAge: '30d', immutable: true }));

  app.use('/api/auth', authRouter);
  app.use('/api/device', deviceRouter);
  app.use('/api/users', requireUser, usersRouter);
  app.use('/api/screens', requireUser, screensRouter);
  app.use('/api/media', requireUser, mediaRouter);
  app.use('/api/playlists', requireUser, playlistsRouter);
  app.use('/api/schedules', requireUser, schedulesRouter);

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
