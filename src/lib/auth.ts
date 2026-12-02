import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { config } from '../config';

export interface TokenPayload {
  sub: string;
  org: string;
  role: string;
}

export const hashPassword = (password: string) => bcrypt.hash(password, 10);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn } as SignOptions);
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, config.jwtSecret) as TokenPayload;
}

export function newDeviceToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/** 6-digit numeric code, easy to read from a TV across the room. */
export function newPairingCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}
