import crypto from 'node:crypto';
import path from 'node:path';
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

export class DecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecryptionError';
  }
}

function getScryptParams(): { N: number; r: number; p: number; maxmem: number } {
  const rawN = (process.env.SCRYPT_COST_N || '').trim();
  let N = 16384;
  if (rawN) {
    const parsed = Number(rawN);
    const minAllowed = process.env.NODE_ENV === 'production' ? 16384 : 1024;
    if (!Number.isInteger(parsed) || parsed < minAllowed || (parsed & (parsed - 1)) !== 0) {
      throw new Error(`FATAL: SCRYPT_COST_N must be a power of 2 >= ${minAllowed}.`);
    }
    N = parsed;
  }
  const r = 8;
  const p = 1;
  return { N, r, p, maxmem: Math.max(32 * 1024 * 1024, 256 * N * r) };
}

function scryptAsyncWithParams(
  password: string,
  salt: string,
  keylen: number,
  params: { N: number; r: number; p: number; maxmem: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, params, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

// Dev-only ephemeral fallback; NEVER used in production.
let devFallbackSecret = '';

interface ParsedKeyEntry {
  keyId: string;
  key: Buffer;
}

function parseSingleKeySpec(rawSpec: string, fallbackId: string, varName: string): ParsedKeyEntry {
  const trimmed = rawSpec.trim();
  let keyId = fallbackId;
  let secretPart = trimmed;

  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 24) {
    const candidateId = trimmed.slice(0, colonIdx).trim();
    if (/^[A-Za-z0-9_-]{1,24}$/.test(candidateId)) {
      keyId = candidateId;
      secretPart = trimmed.slice(colonIdx + 1).trim();
    }
  }

  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(secretPart)) {
    key = Buffer.from(secretPart, 'hex');
  } else {
    try {
      const buf = Buffer.from(secretPart, 'base64');
      if (buf.length === 32) {
        key = buf;
      }
    } catch {
      key = null;
    }
  }

  if (!key || key.length !== 32) {
    throw new Error(
      `FATAL: ${varName} is malformed. Provide a 64-character hex string or 32-byte base64 key (optionally prefixed with "v1:").`
    );
  }
  return { keyId, key };
}

interface KeyRing {
  primary: ParsedKeyEntry | null;
  byId: Map<string, Buffer>;
  allKeys: Buffer[];
}

function loadEncryptionKeyRing(): KeyRing {
  const rawPrimary = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  const rawPrimaryId = (process.env.DATA_ENCRYPTION_KEY_ID || 'v1').trim();
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(rawPrimaryId)) {
    throw new Error('FATAL: DATA_ENCRYPTION_KEY_ID must match ^[A-Za-z0-9_-]{1,24}$.');
  }

  const byId = new Map<string, Buffer>();
  const allKeys: Buffer[] = [];
  let primary: ParsedKeyEntry | null = null;

  if (rawPrimary) {
    primary = parseSingleKeySpec(rawPrimary, rawPrimaryId, 'DATA_ENCRYPTION_KEY');
    byId.set(primary.keyId, primary.key);
    allKeys.push(primary.key);
  }

  const rawPrevious = (process.env.DATA_ENCRYPTION_KEY_PREVIOUS || '').trim();
  if (rawPrevious) {
    const entries = rawPrevious
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    entries.forEach((entry, idx) => {
      const parsed = parseSingleKeySpec(entry, `prev-${idx + 1}`, 'DATA_ENCRYPTION_KEY_PREVIOUS');
      if (!byId.has(parsed.keyId)) {
        byId.set(parsed.keyId, parsed.key);
      }
      allKeys.push(parsed.key);
    });
  }

  return { primary, byId, allKeys };
}

export function validateSecurityConfiguration(): void {
  const isProd = process.env.NODE_ENV === 'production';
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (isProd && envSecret.length < 32) {
    throw new Error(
      'FATAL: SESSION_SECRET must be set to at least 32 characters when NODE_ENV=production.'
    );
  }

  // Validate SCRYPT_COST_N if supplied
  getScryptParams();

  // Validate encryption key format strictly (throws on malformed keys in ALL environments)
  const ring = loadEncryptionKeyRing();
  if (isProd && !ring.primary) {
    throw new Error(
      'FATAL: DATA_ENCRYPTION_KEY is mandatory when NODE_ENV=production. Provide a 64-char hex or 32-byte base64 key.'
    );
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

export function isEncryptionAtRestEnabled(): boolean {
  try {
    return loadEncryptionKeyRing().primary !== null;
  } catch {
    return false;
  }
}

export function getEncryptionStatus(): {
  enabled: boolean;
  mandatory: boolean;
  activeKeyId: string | null;
  keyIdsConfigured: string[];
} {
  const ring = loadEncryptionKeyRing();
  return {
    enabled: ring.primary !== null,
    mandatory: process.env.NODE_ENV === 'production',
    activeKeyId: ring.primary ? ring.primary.keyId : null,
    keyIdsConfigured: Array.from(ring.byId.keys()),
  };
}

export function isEncryptedSensitiveValue(value: string): boolean {
  return value.startsWith('enc:v1:') || value.startsWith('enc:k:');
}

export function needsSensitiveValueRotation(value: string): boolean {
  if (!value) return false;
  const ring = loadEncryptionKeyRing();
  if (!ring.primary) return false;
  if (!isEncryptedSensitiveValue(value)) return true;
  if (value.startsWith('enc:k:')) {
    const parts = value.split(':');
    return parts[2] !== ring.primary.keyId;
  }
  return true; // legacy enc:v1: upgrades to versioned enc:k:<kid>:
}

export function encryptSensitiveValue(plain: string): string {
  if (!plain) return '';
  const ring = loadEncryptionKeyRing();
  if (!ring.primary) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: Cannot persist sensitive value without DATA_ENCRYPTION_KEY in production.');
    }
    return plain;
  }
  const actualPlain = isEncryptedSensitiveValue(plain) ? decryptSensitiveValue(plain) : plain;
  if (!actualPlain) return '';
  const { keyId, key } = ring.primary;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(keyId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(actualPlain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:k:${keyId}:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSensitiveValue(value: string): string {
  if (!value) return '';
  if (!isEncryptedSensitiveValue(value)) return value;

  const ring = loadEncryptionKeyRing();
  if (ring.allKeys.length === 0) {
    throw new DecryptionError('Encrypted field cannot be decrypted because DATA_ENCRYPTION_KEY is not configured.');
  }

  if (value.startsWith('enc:k:')) {
    const parts = value.split(':');
    if (parts.length !== 6) {
      throw new DecryptionError('Malformed versioned encrypted field payload.');
    }
    const kid = parts[2]!;
    const iv = Buffer.from(parts[3]!, 'base64url');
    const tag = Buffer.from(parts[4]!, 'base64url');
    const data = Buffer.from(parts[5]!, 'base64url');
    const candidate = ring.byId.get(kid);
    const tryKeys = candidate ? [candidate, ...ring.allKeys.filter((k) => k !== candidate)] : ring.allKeys;
    for (const k of tryKeys) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
        decipher.setAAD(Buffer.from(kid, 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        // try next configured key
      }
    }
    throw new DecryptionError(`Failed to decrypt sensitive field (keyId=${kid}). Verify DATA_ENCRYPTION_KEY / DATA_ENCRYPTION_KEY_PREVIOUS.`);
  }

  // Legacy enc:v1:<iv>:<tag>:<ct>
  const parts = value.split(':');
  if (parts.length !== 5) {
    throw new DecryptionError('Malformed legacy encrypted field payload.');
  }
  const iv = Buffer.from(parts[2]!, 'base64url');
  const tag = Buffer.from(parts[3]!, 'base64url');
  const data = Buffer.from(parts[4]!, 'base64url');
  for (const k of ring.allKeys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      // try next key
    }
  }
  throw new DecryptionError('Failed to decrypt legacy sensitive field. Verify DATA_ENCRYPTION_KEY.');
}

export function encryptBufferIfEnabled(buffer: Buffer): { data: Buffer; encrypted: boolean; keyId?: string } {
  const ring = loadEncryptionKeyRing();
  if (!ring.primary) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: Cannot store uploaded file unencrypted in production.');
    }
    return { data: buffer, encrypted: false };
  }
  const { keyId, key } = ring.primary;
  const kidBytes = Buffer.from(keyId, 'utf8');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(kidBytes);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    data: Buffer.concat([Buffer.from('CLENC2', 'ascii'), Buffer.from([kidBytes.length]), kidBytes, iv, tag, encrypted]),
    encrypted: true,
    keyId,
  };
}

export function decryptBufferIfNeeded(buffer: Buffer, encrypted: boolean | undefined): Buffer {
  if (!encrypted) return buffer;
  const ring = loadEncryptionKeyRing();
  if (ring.allKeys.length === 0) {
    throw new DecryptionError('Encrypted file cannot be read because DATA_ENCRYPTION_KEY is not configured.');
  }
  const magic = buffer.subarray(0, 6).toString('ascii');

  if (magic === 'CLENC2') {
    if (buffer.length < 7) {
      throw new DecryptionError('Truncated CLENC2 encrypted file payload.');
    }
    const kidLen = buffer[6]!;
    if (kidLen < 1 || kidLen > 24 || buffer.length < 7 + kidLen + 12 + 16) {
      throw new DecryptionError('Corrupt CLENC2 encrypted file header.');
    }
    const kidBytes = buffer.subarray(7, 7 + kidLen);
    const kid = kidBytes.toString('utf8');
    const offset = 7 + kidLen;
    const iv = buffer.subarray(offset, offset + 12);
    const tag = buffer.subarray(offset + 12, offset + 28);
    const payload = buffer.subarray(offset + 28);
    const candidate = ring.byId.get(kid);
    const tryKeys = candidate ? [candidate, ...ring.allKeys.filter((k) => k !== candidate)] : ring.allKeys;
    for (const k of tryKeys) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
        decipher.setAAD(kidBytes);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(payload), decipher.final()]);
      } catch {
        // try next key
      }
    }
    throw new DecryptionError(`Failed to decrypt uploaded file (keyId=${kid}).`);
  }

  if (magic === 'CLENC1' && buffer.length >= 35) {
    const iv = buffer.subarray(6, 18);
    const tag = buffer.subarray(18, 34);
    const payload = buffer.subarray(34);
    for (const k of ring.allKeys) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(payload), decipher.final()]);
      } catch {
        // try next key
      }
    }
    throw new DecryptionError('Failed to decrypt legacy CLENC1 uploaded file.');
  }

  throw new DecryptionError('Invalid encrypted file payload signature.');
}

export function encryptStoreSnapshotIfEnabled(plainJson: string): string {
  const ring = loadEncryptionKeyRing();
  if (!ring.primary) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: DATA_ENCRYPTION_KEY is mandatory in production.');
    }
    return plainJson;
  }
  const { keyId, key } = ring.primary;
  const iv = crypto.randomBytes(12);
  const aad = Buffer.from(`store:${keyId}`, 'utf8');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plainJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    format: 'CLSTORE1',
    keyId,
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ct: ct.toString('base64url'),
  });
}

export function isEncryptedStoreSnapshot(raw: string): boolean {
  const trimmed = raw.trimStart();
  return trimmed.startsWith('{') && raw.includes('"format":"CLSTORE1"') || raw.includes('"format": "CLSTORE1"');
}

export function decryptStoreSnapshotIfNeeded(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  let maybeEnvelope: { format?: unknown; keyId?: unknown; iv?: unknown; tag?: unknown; ct?: unknown } | null = null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { format?: unknown; keyId?: unknown; iv?: unknown; tag?: unknown; ct?: unknown };
      if (parsed && parsed.format === 'CLSTORE1') {
        maybeEnvelope = parsed;
      }
    } catch {
      return raw; // Let loadDb JSON parser preserve .corrupt snapshot
    }
  }
  if (!maybeEnvelope) return raw;

  const ring = loadEncryptionKeyRing();
  if (ring.allKeys.length === 0) {
    throw new DecryptionError('Encrypted store.json cannot be read without DATA_ENCRYPTION_KEY.');
  }
  if (
    typeof maybeEnvelope.keyId !== 'string' ||
    typeof maybeEnvelope.iv !== 'string' ||
    typeof maybeEnvelope.tag !== 'string' ||
    typeof maybeEnvelope.ct !== 'string'
  ) {
    throw new DecryptionError('Encrypted store.json envelope is malformed.');
  }

  const kid = maybeEnvelope.keyId;
  const iv = Buffer.from(maybeEnvelope.iv, 'base64url');
  const tag = Buffer.from(maybeEnvelope.tag, 'base64url');
  const ct = Buffer.from(maybeEnvelope.ct, 'base64url');
  const aad = Buffer.from(`store:${kid}`, 'utf8');
  const candidate = ring.byId.get(kid);
  const tryKeys = candidate ? [candidate, ...ring.allKeys.filter((k) => k !== candidate)] : ring.allKeys;
  for (const k of tryKeys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    } catch {
      // try next key
    }
  }
  throw new DecryptionError(`Failed to decrypt store.json envelope (keyId=${kid}).`);
}

export const SESSION_COOKIE_NAME = 'cl_session';
export const SESSION_ABSOLUTE_TTL_SECONDS = 60 * 60 * 8; // 8 hours max lifetime
export const SESSION_IDLE_TTL_SECONDS = 60 * 60 * 2; // 2 hours idle timeout

export interface SessionPayload {
  sessionId: string;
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
  const params = getScryptParams();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsyncWithParams(password, salt, 64, params);
  return `$scrypt$n=${params.N}$r=${params.r}$p=${params.p}$${salt}$${derived.toString('hex')}`;
}

export function hashPasswordSync(password: string): string {
  const params = getScryptParams();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, params).toString('hex');
  return `$scrypt$n=${params.N}$r=${params.r}$p=${params.p}$${salt}$${derived}`;
}

export function needsPasswordRehash(storedHash: string): boolean {
  if (!storedHash.startsWith('$scrypt$')) return true;
  const parts = storedHash.split('$');
  // ["", "scrypt", "n=16384", "r=8", "p=1", salt, hash]
  if (parts.length !== 7) return true;
  const nVal = Number((parts[2] || '').replace(/^n=/, ''));
  return nVal < getScryptParams().N;
}

const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = crypto.scryptSync('dummy-timing-equalisation-secret', DUMMY_SALT, 64, { N: 16384, r: 8, p: 1 }).toString('hex');

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith('$scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 7) return false;
    const N = Number((parts[2] || '').replace(/^n=/, ''));
    const r = Number((parts[3] || '').replace(/^r=/, ''));
    const p = Number((parts[4] || '').replace(/^p=/, ''));
    const salt = parts[5];
    const hashHex = parts[6];
    if (!salt || !hashHex || !Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || N < 1024) {
      return false;
    }
    try {
      const derived = await scryptAsyncWithParams(password, salt, 64, {
        N,
        r,
        p,
        maxmem: Math.max(32 * 1024 * 1024, 256 * N * r),
      });
      const expected = Buffer.from(hashHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  // Legacy <salt>:<hashHex> support
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = await scryptAsyncWithParams(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 });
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

// RFC 4648 Base32 & RFC 6238 TOTP MFA (Authenticator-based)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid Base32 TOTP secret.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildTotpOtpauthUri(secret: string, accountEmail: string, issuer = 'CentricLabs SME Suite'): string {
  const label = encodeURIComponent(`${issuer}:${accountEmail}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secret: string, counterStep: number): string {
  const key = base32Decode(secret);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counterStep / 0x1_0000_0000);
  const low = counterStep >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binCode =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binCode % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secret: string,
  rawCode: string,
  lastUsedStep?: number,
  nowMs = Date.now()
): { valid: true; step: number } | { valid: false } {
  const code = rawCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return { valid: false };
  const currentStep = Math.floor(nowMs / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const step = currentStep + offset;
    if (lastUsedStep !== undefined && step <= lastUsedStep) continue;
    const expected = computeTotpCode(secret, step);
    const a = Buffer.from(code, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { valid: true, step };
    }
  }
  return { valid: false };
}

export function generateBackupRecoveryCodes(count = 8): { plainCodes: string[]; codeHashes: string[] } {
  const plainCodes: string[] = [];
  const codeHashes: string[] = [];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < count; i++) {
    let raw = '';
    const bytes = crypto.randomBytes(10);
    for (let j = 0; j < 10; j++) {
      raw += alphabet[bytes[j]! % alphabet.length]!;
    }
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    plainCodes.push(formatted);
    codeHashes.push(hashOneTimeToken(formatted.replace(/-/g, '').toUpperCase()));
  }
  return { plainCodes, codeHashes };
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]+/g, '').toUpperCase();
}

export function signMfaChallengeToken(userId: string, tenantId: string, tokenVersion: number): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    typ: 'mfa_challenge',
    userId,
    tenantId,
    tokenVersion,
    iat: now,
    exp: now + 300, // 5 minutes
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyMfaChallengeToken(
  token: string
): { userId: string; tenantId: string; tokenVersion: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      typ?: string;
      userId?: string;
      tenantId?: string;
      tokenVersion?: number;
      exp?: number;
    };
    const now = Math.floor(Date.now() / 1000);
    if (
      parsed.typ !== 'mfa_challenge' ||
      !parsed.userId ||
      !parsed.tenantId ||
      typeof parsed.tokenVersion !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < now
    ) {
      return null;
    }
    return { userId: parsed.userId, tenantId: parsed.tenantId, tokenVersion: parsed.tokenVersion };
  } catch {
    return null;
  }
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
    if (
      !decoded.sessionId ||
      !decoded.userId ||
      !decoded.tenantId ||
      !decoded.role ||
      typeof decoded.tokenVersion !== 'number'
    ) {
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

const AISTUDIO_HOST_REGEX = /^ais-(?:dev|pre)-[a-z0-9-]+(?:\.[a-z0-9-]+)?\.run\.app(?::\d+)?$/i;
const AISTUDIO_ORIGIN_REGEX = /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+(?:\.[a-z0-9-]+)?\.run\.app$/i;

export function isAiStudioPreviewOrigin(origin: string): boolean {
  return AISTUDIO_ORIGIN_REGEX.test(origin.trim());
}

export function isAiStudioIframeRequest(req: Request): boolean {
  const xfHost = String(req.headers['x-forwarded-host'] || '').toLowerCase();
  const host = String(req.headers.host || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  if (process.env.ALLOW_AISTUDIO_EMBEDDING === 'true') {
    return (
      AISTUDIO_HOST_REGEX.test(xfHost) ||
      AISTUDIO_HOST_REGEX.test(host) ||
      AISTUDIO_ORIGIN_REGEX.test(origin)
    );
  }
  // Only recognize explicit ais-dev/ais-pre Cloud Run preview hosts
  return (
    AISTUDIO_HOST_REGEX.test(xfHost) ||
    AISTUDIO_HOST_REGEX.test(host) ||
    AISTUDIO_ORIGIN_REGEX.test(origin)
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
    if (https || process.env.NODE_ENV === 'production') parts.push('Secure');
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

// Pluggable sliding-window rate limiter with exponential lockout & explicit reset
export interface LimiterBucket {
  hits: number[];
  lockUntil: number;
  lockCount: number;
}

export interface RateLimitStore {
  get(key: string): LimiterBucket | undefined;
  set(key: string, bucket: LimiterBucket): void;
  delete(key: string): void;
  entries(): IterableIterator<[string, LimiterBucket]>;
}

class MemoryRateLimitStore implements RateLimitStore {
  private map = new Map<string, LimiterBucket>();
  get(key: string) {
    return this.map.get(key);
  }
  set(key: string, bucket: LimiterBucket) {
    this.map.set(key, bucket);
  }
  delete(key: string) {
    this.map.delete(key);
  }
  entries() {
    return this.map.entries();
  }
}

export interface RateLimitMiddleware {
  (req: Request, res: Response, next: NextFunction): void;
  reset(req: Request, secondaryValue?: string): void;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  secondaryExtractor?: (req: Request) => string;
  secondaryMaxRequests?: number;
  exponentialLockout?: boolean;
  store?: RateLimitStore;
}): RateLimitMiddleware {
  const ipStore = options.store || new MemoryRateLimitStore();
  const secondaryStore = new MemoryRateLimitStore();

  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const store of [ipStore, secondaryStore]) {
      for (const [key, bucket] of store.entries()) {
        bucket.hits = bucket.hits.filter((ts) => now - ts < options.windowMs);
        if (bucket.hits.length === 0 && bucket.lockUntil <= now) {
          store.delete(key);
        }
      }
    }
  }, 60_000);
  pruneInterval.unref();

  function evaluateBucket(
    store: RateLimitStore,
    key: string,
    limit: number,
    now: number
  ): { blocked: true; retryAfterSec: number; remaining: number } | { blocked: false; remaining: number } {
    let bucket = store.get(key);
    if (!bucket) {
      bucket = { hits: [], lockUntil: 0, lockCount: 0 };
      store.set(key, bucket);
    }

    if (bucket.lockUntil > now) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((bucket.lockUntil - now) / 1000)),
        remaining: 0,
      };
    }

    bucket.hits = bucket.hits.filter((ts) => now - ts < options.windowMs);
    if (bucket.hits.length >= limit) {
      if (options.exponentialLockout) {
        bucket.lockCount = Math.min(6, bucket.lockCount + 1);
        const lockoutMs = Math.min(15 * 60_000, 15_000 * Math.pow(2, bucket.lockCount - 1));
        bucket.lockUntil = now + lockoutMs;
        store.set(key, bucket);
        return {
          blocked: true,
          retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1000)),
          remaining: 0,
        };
      }
      const oldest = bucket.hits[0] || now;
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((options.windowMs - (now - oldest)) / 1000)),
        remaining: 0,
      };
    }

    bucket.hits.push(now);
    store.set(key, bucket);
    return { blocked: false, remaining: Math.max(0, limit - bucket.hits.length) };
  }

  const middleware = ((req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const ipKey = `${options.keyPrefix}:ip:${ip}`;
    const ipCheck = evaluateBucket(ipStore, ipKey, options.maxRequests, now);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(ipCheck.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil((now + options.windowMs) / 1000)));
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
          secondaryStore,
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
  }) as RateLimitMiddleware;

  middleware.reset = (req: Request, secondaryValue?: string) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    ipStore.delete(`${options.keyPrefix}:ip:${ip}`);
    const secVal = (secondaryValue ?? (options.secondaryExtractor ? options.secondaryExtractor(req) : ''))
      .trim()
      .toLowerCase();
    if (secVal) {
      secondaryStore.delete(`${options.keyPrefix}:sec:${secVal}`);
    }
  };

  return middleware;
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

export function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(password|secret|token|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(\d{4,12})(\d{4})\b/g, (_m, prefix: string, last4: string) =>
      prefix.length >= 4 ? `${'*'.repeat(prefix.length)}${last4}` : `${prefix}${last4}`
    );
}

// File Upload Magic-Byte Validation, Extension Consistency, Base64 Checking & Malware/Active-Content Scanning
const ALLOWED_UPLOAD_EXT_BY_MIME: Record<string, readonly string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
};

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const SUSPICIOUS_EMBEDDED_PATTERNS = [
  /<script\b/i,
  /<\?php\b/i,
  /<!doctype\s+html/i,
  /<svg\b[^>]*>/i,
  /\bon(?:load|error|click)\s*=/i,
];
const DANGEROUS_PDF_ACTIONS = [
  /\/JavaScript\b/i,
  /\/JS\b/,
  /\/Launch\b/i,
  /\/OpenAction\b/i,
  /\/SubmitForm\b/i,
  /\/ImportData\b/i,
  /\/RichMedia\b/i,
];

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

export function scanUploadedBuffer(mimeType: string, buffer: Buffer): { ok: true } | { ok: false; error: string } {
  const latin1 = buffer.toString('latin1');
  if (latin1.includes(EICAR_SIGNATURE)) {
    return { ok: false, error: 'Upload rejected: malware signature detected.' };
  }
  for (const pat of SUSPICIOUS_EMBEDDED_PATTERNS) {
    if (pat.test(latin1)) {
      return { ok: false, error: 'Upload rejected: active script or HTML content is not allowed inside files.' };
    }
  }
  if (mimeType === 'application/pdf') {
    for (const pat of DANGEROUS_PDF_ACTIONS) {
      if (pat.test(latin1)) {
        return { ok: false, error: 'Upload rejected: PDF contains active JavaScript or external launch actions.' };
      }
    }
  }
  return { ok: true };
}

export function validateUploadedFile(
  mimeType: string,
  buffer: Buffer,
  fileName?: string
): { ok: true; ext: string } | { ok: false; error: string } {
  const allowedExts = ALLOWED_UPLOAD_EXT_BY_MIME[mimeType];
  if (!allowedExts) {
    return { ok: false, error: 'Unsupported file type. Only PNG, JPG, WEBP, and PDF are allowed.' };
  }
  if (fileName) {
    const ext = path.extname(fileName).replace(/^\./, '').toLowerCase();
    if (ext && !allowedExts.includes(ext)) {
      return { ok: false, error: `File extension (.${ext}) does not match declared file type (${mimeType}).` };
    }
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Empty file upload rejected.' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'File exceeds the 2 MB maximum upload size.' };
  }

  let magicOk = false;
  let ext = allowedExts[0]!;
  if (mimeType === 'image/png') {
    magicOk =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    if (!magicOk) return { ok: false, error: 'Invalid PNG file signature.' };
  } else if (mimeType === 'image/jpeg') {
    magicOk = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    ext = 'jpg';
    if (!magicOk) return { ok: false, error: 'Invalid JPEG file signature.' };
  } else if (mimeType === 'image/webp') {
    magicOk =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!magicOk) return { ok: false, error: 'Invalid WEBP file signature.' };
  } else if (mimeType === 'application/pdf') {
    magicOk = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    if (!magicOk) return { ok: false, error: 'Invalid PDF file signature.' };
  }

  const scan = scanUploadedBuffer(mimeType, buffer);
  if (!scan.ok) return scan;

  return { ok: true, ext };
}
