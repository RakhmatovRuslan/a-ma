import 'dotenv/config';
import path from 'node:path';

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing env variable ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: required('JWT_SECRET', process.env.NODE_ENV === 'production' ? undefined : 'dev-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  uploadDir: path.resolve(process.env.UPLOAD_DIR ?? './uploads'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 1024),
  /** Public base URL used in device manifests, e.g. https://api.smartcast.uz. Falls back to the request host. */
  publicUrl: process.env.PUBLIC_URL?.replace(/\/$/, ''),
  corsOrigins: (process.env.CORS_ORIGINS ?? '*').split(',').map((s) => s.trim()),
  pairingCodeTtlMin: Number(process.env.PAIRING_CODE_TTL_MIN ?? 60),
  /** A screen counts as online if it sent a heartbeat within this window. */
  onlineWindowSec: Number(process.env.ONLINE_WINDOW_SEC ?? 90),
  allowRegistration: (process.env.ALLOW_REGISTRATION ?? 'true') === 'true',
};
