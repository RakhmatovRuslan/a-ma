import type { NextFunction, Request, Response } from 'express';
import { verifyToken, type TokenPayload } from '../lib/auth';
import { HttpError } from '../lib/errors';
import { prisma } from '../lib/prisma';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: TokenPayload;
      screenId?: string;
    }
  }
}

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  const token = bearer(req);
  if (!token) return next(new HttpError(401, 'Unauthorized'));
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    next(new HttpError(401, 'Invalid or expired token'));
  }
}

export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, 'Forbidden'));
    next();
  };
}

export async function requireDevice(req: Request, _res: Response, next: NextFunction) {
  const token = bearer(req) ?? (req.headers['x-device-token'] as string | undefined);
  if (!token) return next(new HttpError(401, 'Device token required'));
  const screen = await prisma.screen.findUnique({ where: { deviceToken: token }, select: { id: true } });
  if (!screen) return next(new HttpError(401, 'Unknown device'));
  req.screenId = screen.id;
  next();
}

/** Organization id of the logged-in user. */
export const orgId = (req: Request) => req.user!.org;
