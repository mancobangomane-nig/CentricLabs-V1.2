import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';
import {
  sanitizeText,
  sanitizeMultilineText,
  isValidEmail,
  parseBoundedNumber,
  isOneOf,
  validatePasswordPolicy,
} from '../shared/validators.ts';
import { isValidCalendarISODate } from '../shared/dates.ts';
import type { UserRole } from '../src/types/index.ts';

export {
  sanitizeText,
  sanitizeMultilineText,
  isValidEmail,
  parseBoundedNumber,
  isOneOf,
  validatePasswordPolicy,
  isValidCalendarISODate as isValidISODate,
};

const scryptAsync = promisify(crypto.scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number
) => Promise<Buffer>;

// Dev-only ephemeral fallback; NEVER used in production.
let devFallbackSecret = '';

export function validateSecurityConfiguration(): void {
  const isProd = process.env.NODE_ENV === 'production';
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (isProd) {
    if (envSecret.length < 32) {
      throw new Error(
        'FATAL: SESSION_SECRET must be set to at least 32 characters when NODE_ENV=production.'
      );
    }
  }
}

function getSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 32) {
    return envSecret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET missing in production.');
  }
  if (!devFallbackSecret) {
    devFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return devFallbackSecret;
}

// Optional AES-256-GCM encryption at rest when DATA_ENCRYPTION_KEY is provided (64 hex chars or 32-byte base64)
function getEncryptionKey(): Buffer | null {
  const raw = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  try {
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
  } catch {
    // ignore invalid base64
  }
  return null;
}

export function isEncryptionAtRestEnabled(): boolean {
  return getEncryptionKey() !== null;
}

export function encryptSensitiveValue(plain: string): string {
  if (!plain) return '';
  const key = getEncryptionKey();
  if (!key) return plain;
  if (plain.startsWith('enc:v1:')) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSensitiveValue(value: string): string {
  if (!value) return '';
  if (!value.startsWith('enc:v1:')) return value;
  const key = getEncryptionKey();
  if (!key) return '';
  const parts = value.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2]!, 'base64url');
    const tag = Buffer.from(parts[3]!, 'base64url');
    const data = Buffer.from(parts[4]!, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function encryptBufferIfEnabled(buffer: Buffer): { data: Buffer; encrypted: boolean } {
  const key = getEncryptionKey();
  if (!key) return { data: buffer, encrypted: false };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    data: Buffer.concat([Buffer.from('CLENC1', 'ascii'), iv, tag, encrypted]),
    encrypted: true,
  };
}

export function decryptBufferIfNeeded(buffer: Buffer, encrypted: boolean | undefined): Buffer {
  if (!encrypted) return buffer;
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('Encrypted file cannot be read because DATA_ENCRYPTION_KEY is not configured.');
  }
  const magic = buffer.subarray(0, 6).toString('ascii');
  if (magic !== 'CLENC1' || buffer.length < 35) {
    throw new Error('Invalid encrypted file payload.');
  }
  const iv = buffer.subarray(6, 18);
  const tag = buffer.subarray(18, 34);
  const payload = buffer.subarray(34);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]);
}

export const SESSION_COOKIE_NAME = 'cl_session';
export const SESSION_ABSOLUTE_TTL_SECONDS = 60 * 60 * 8; // 8 hours max lifetime
export const SESSION_IDLE_TTL_SECONDS = 60 * 60 * 2; // 2 hours idle timeout

export interface SessionPayload {
  userId: string;
  tenantId: string;
  role: UserRole;
  email: string;
  name: string;
  title: string;
  tokenVersion: number;
  iat: number;
  lastActivity: number;
  exp: number;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = crypto.scryptSync('dummy-timing-equalisation-secret', DUMMY_SALT, 64).toString('hex');

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = await scryptAsync(password, salt, 64);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password || 'x', `${DUMMY_SALT}:${DUMMY_HASH}`);
}

export function hashOneTimeToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signSessionToken(
  payload: Omit<SessionPayload, 'iat' | 'lastActivity' | 'exp'>,
  existingIat?: number
): string {
  const now = Math.floor(Date.now() / 1000);
  const iat = existingIat ?? now;
  const fullPayload: SessionPayload = {
    ...payload,
    iat,
    lastActivity: now,
    exp: iat + SESSION_ABSOLUTE_TTL_SECONDS,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const decoded = JSON.parse(base64UrlDecode(encoded)) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded || typeof decoded.exp !== 'number' || typeof decoded.lastActivity !== 'number') {
      return null;
    }
    if (decoded.exp < now) return null;
    if (now - decoded.lastActivity > SESSION_IDLE_TTL_SECONDS) return null;
    if (!decoded.userId || !decoded.tenantId || !decoded.role || typeof decoded.tokenVersion !== 'number') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = Object.create(null);
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string' && xfProto.toLowerCase().includes('https')) return true;
  return false;
}

function isAiStudioIframeRequest(req: Request): boolean {
  const xfHost = String(req.headers['x-forwarded-host'] || '').toLowerCase();
  const host = String(req.headers.host || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  return (
    /^ais-(?:dev|pre)-/.test(xfHost) ||
    xfHost.endsWith('.run.app') ||
    /^ais-(?:dev|pre)-/.test(host) ||
    host.endsWith('.run.app') ||
    origin.includes('.run.app')
  );
}

function buildCookieAttributes(req: Request, maxAgeSec: number): string[] {
  const https = isHttpsRequest(req);
  const rawEnvSameSite = (process.env.COOKIE_SAMESITE || '').trim().toLowerCase();
  const useNone = rawEnvSameSite === 'none' || isAiStudioIframeRequest(req);
  const parts = ['Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`];
  if (useNone) {
    parts.push('SameSite=None');
    parts.push('Secure');
    parts.push('Partitioned');
  } else {
    parts.push('SameSite=Lax');
    if (https) parts.push('Secure');
  }
  return parts;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const attrs = buildCookieAttributes(req, SESSION_ABSOLUTE_TTL_SECONDS);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs.join('; ')}`);
}

export function clearSessionCookie(req: Request, res: Response): void {
  const attrs = buildCookieAttributes(req, 0);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs.join('; ')}`);
}

// Sliding-window rate limiter using req.ip + optional independent secondary bucket + pruning
interface LimiterBucket {
  hits: number[];
  lockUntil: number;
  lockCount: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  secondaryExtractor?: (req: Request) => string;
  secondaryMaxRequests?: number;
  exponentialLockout?: boolean;
}) {
  const ipBuckets = new Map<string, LimiterBucket>();
  const secondaryBuckets = new Map<string, LimiterBucket>();

  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const map of [ipBuckets, secondaryBuckets]) {
      for (const [key, bucket] of map.entries()) {
        bucket.hits = bucket.hits.filter((ts) => now - ts < options.windowMs);
        if (bucket.hits.length === 0 && bucket.lockUntil <= now) {
          map.delete(key);
        }
      }
    }
  }, 60_000);
  pruneInterval.unref();

  function evaluateBucket(
    map: Map<string, LimiterBucket>,
    key: string,
    limit: number,
    now: number
  ): { blocked: true; retryAfterSec: number } | { blocked: false } {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { hits: [], lockUntil: 0, lockCount: 0 };
      map.set(key, bucket);
    }

    if (bucket.lockUntil > now) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((bucket.lockUntil - now) / 1000)) };
    }

    bucket.hits = bucket.hits.filter((ts) => now - ts < options.windowMs);
    if (bucket.hits.length >= limit) {
      if (options.exponentialLockout) {
        bucket.lockCount = Math.min(6, bucket.lockCount + 1);
        const lockoutMs = Math.min(15 * 60_000, 15_000 * Math.pow(2, bucket.lockCount - 1));
        bucket.lockUntil = now + lockoutMs;
        return { blocked: true, retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1000)) };
      }
      const oldest = bucket.hits[0] || now;
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((options.windowMs - (now - oldest)) / 1000)),
      };
    }

    bucket.hits.push(now);
    return { blocked: false };
  }

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const ipKey = `${options.keyPrefix}:ip:${ip}`;
    const ipCheck = evaluateBucket(ipBuckets, ipKey, options.maxRequests, now);
    if (ipCheck.blocked) {
      res.setHeader('Retry-After', String(ipCheck.retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${ipCheck.retryAfterSec} seconds and try again.`,
        retryAfterSeconds: ipCheck.retryAfterSec,
      });
      return;
    }

    if (options.secondaryExtractor) {
      const secVal = options.secondaryExtractor(req).trim().toLowerCase();
      if (secVal) {
        const secKey = `${options.keyPrefix}:sec:${secVal}`;
        const secCheck = evaluateBucket(
          secondaryBuckets,
          secKey,
          options.secondaryMaxRequests ?? options.maxRequests,
          now
        );
        if (secCheck.blocked) {
          res.setHeader('Retry-After', String(secCheck.retryAfterSec));
          res.status(429).json({
            error: `Too many attempts for this account. Please wait ${secCheck.retryAfterSec} seconds and try again.`,
            retryAfterSeconds: secCheck.retryAfterSec,
          });
          return;
        }
      }
    }

    next();
  };
}

// Prototype-pollution & NoSQL operator scrubber
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function scrubObject<T>(value: T, depth = 0): T {
  if (depth > 12 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubObject(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k) || k.startsWith('$') || k.includes('.')) {
      continue;
    }
    clean[k] = scrubObject(v, depth + 1);
  }
  return clean as T;
}

// File Upload Magic-Byte Validation & Strict Base64 Checking
const ALLOWED_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export function decodeAndValidateBase64(dataBase64: string): Buffer | null {
  const raw = dataBase64.includes(',') ? dataBase64.split(',')[1] || '' : dataBase64;
  const cleaned = raw.replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 3_000_000 || cleaned.length % 4 !== 0) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return null;
  }
  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return null;
  }
  return buffer;
}

export function validateUploadedFile(
  mimeType: string,
  buffer: Buffer
): { ok: true; ext: string } | { ok: false; error: string } {
  if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
    return { ok: false, error: 'Unsupported file type. Only PNG, JPG, WEBP, and PDF are allowed.' };
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Empty file upload rejected.' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'File exceeds the 2 MB maximum upload size.' };
  }

  if (mimeType === 'image/png') {
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    return isPng ? { ok: true, ext: 'png' } : { ok: false, error: 'Invalid PNG file signature.' };
  }
  if (mimeType === 'image/jpeg') {
    const isJpg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    return isJpg ? { ok: true, ext: 'jpg' } : { ok: false, error: 'Invalid JPEG file signature.' };
  }
  if (mimeType === 'image/webp') {
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return isWebp ? { ok: true, ext: 'webp' } : { ok: false, error: 'Invalid WEBP file signature.' };
  }
  if (mimeType === 'application/pdf') {
    const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    return isPdf ? { ok: true, ext: 'pdf' } : { ok: false, error: 'Invalid PDF file signature.' };
  }

  return { ok: false, error: 'Unsupported file type.' };
}
