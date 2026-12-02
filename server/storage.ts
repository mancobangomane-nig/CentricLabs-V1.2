import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  decryptBufferIfNeeded,
  encryptBufferIfEnabled,
} from './security.ts';

export class StorageIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageIntegrityError';
  }
}

export interface ObjectPutParams {
  tenantId: string;
  uploadId: string;
  ext: string;
  buffer: Buffer;
  retentionDays?: number;
}

export interface ObjectPutResult {
  storageKey: string;
  sizeBytes: number;
  sha256: string;
  encrypted: boolean;
  retentionUntil: string;
}

export interface ObjectStorageProvider {
  readonly driverName: string;
  putObject(params: ObjectPutParams): ObjectPutResult;
  getObject(params: {
    storageKey: string;
    encrypted?: boolean;
    expectedSha256?: string;
    legacyFallbackName?: string;
  }): Buffer | null;
  deleteObject(storageKey: string, legacyFallbackName?: string): boolean;
  reEncryptObject(params: {
    storageKey: string;
    encrypted?: boolean;
    expectedSha256?: string;
  }): { updated: boolean; encrypted: boolean; sha256: string };
  signDownloadUrl(params: {
    uploadId: string;
    tenantId: string;
    ttlSeconds?: number;
  }): { url: string; expiresAt: string; exp: number };
  verifySignedDownload(params: {
    uploadId: string;
    tenantId: string;
    expRaw: string;
    sigRaw: string;
  }): { ok: true } | { ok: false; error: string };
  checkHealth(): { ok: boolean; driver: string; writable: boolean; error?: string };
}

function resolveDataDir(): string {
  const configured = (process.env.DATA_DIR || '.data').trim();
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

export function resolvePrivateObjectRoot(): string {
  const explicit = (process.env.OBJECT_STORAGE_DIR || '').trim();
  if (explicit) {
    return path.isAbsolute(explicit) ? explicit : path.resolve(process.cwd(), explicit);
  }
  return path.join(resolveDataDir(), 'objects');
}

export function resolveLegacyUploadsDir(): string {
  return path.join(resolveDataDir(), 'uploads');
}

function getSigningSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) return `storage-sig:${envSecret}`;
  const encKey = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (encKey.length >= 16) return `storage-sig:${encKey}`;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET is required for signed object URLs in production.');
  }
  if (!globalThis.__centricStorageDevSecret) {
    globalThis.__centricStorageDevSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__centricStorageDevSecret;
}

declare global {
  var __centricStorageDevSecret: string | undefined;
}

function sanitizeKeySegment(segment: string): string {
  return segment.replace(/[^A-Za-z0-9_.-]/g, '_');
}

export class PrivateDiskObjectStorage implements ObjectStorageProvider {
  readonly driverName = 'private-encrypted-object-store';

  private ensureRoot(): string {
    const root = resolvePrivateObjectRoot();
    if (!fs.existsSync(root)) {
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    }
    return root;
  }

  private resolveSafePath(storageKey: string): string | null {
    const root = this.ensureRoot();
    const cleaned = storageKey.replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
    const resolved = path.resolve(root, cleaned);
    if (!resolved.startsWith(root + path.sep)) return null;
    return resolved;
  }

  putObject(params: ObjectPutParams): ObjectPutResult {
    this.ensureRoot();
    const tenantSeg = sanitizeKeySegment(params.tenantId);
    const safeExt = sanitizeKeySegment(params.ext || 'bin');
    const storageKey = `${tenantSeg}/${params.uploadId}.${safeExt}.enc`;
    const resolved = this.resolveSafePath(storageKey);
    if (!resolved) {
      throw new Error('Invalid object storage key.');
    }

    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
    }

    const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const { data, encrypted } = encryptBufferIfEnabled(params.buffer);
    const tmpPath = `${resolved}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, data, { mode: 0o600 });
    fs.renameSync(tmpPath, resolved);

    const ttlDays = Math.max(
      1,
      Math.floor(params.retentionDays ?? (Number(process.env.UPLOAD_RETENTION_DAYS || 2555) || 2555))
    );
    const retentionUntil = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

    return {
      storageKey,
      sizeBytes: params.buffer.length,
      sha256,
      encrypted,
      retentionUntil,
    };
  }

  getObject(params: {
    storageKey: string;
    encrypted?: boolean;
    expectedSha256?: string;
    legacyFallbackName?: string;
  }): Buffer | null {
    let targetPath = this.resolveSafePath(params.storageKey);
    if (!targetPath || !fs.existsSync(targetPath)) {
      const legacyDir = resolveLegacyUploadsDir();
      const candidateName = path.basename(params.legacyFallbackName || params.storageKey);
      const legacyResolved = path.resolve(legacyDir, candidateName);
      if (legacyResolved.startsWith(legacyDir + path.sep) && fs.existsSync(legacyResolved)) {
        targetPath = legacyResolved;
      } else {
        return null;
      }
    }

    const raw = fs.readFileSync(targetPath);
    const plain = decryptBufferIfNeeded(raw, params.encrypted);
    if (params.expectedSha256) {
      const actualSha = crypto.createHash('sha256').update(plain).digest('hex');
      if (actualSha !== params.expectedSha256) {
        throw new StorageIntegrityError(
          `Stored object integrity check failed (expected=${params.expectedSha256.slice(0, 12)}, got=${actualSha.slice(0, 12)}).`
        );
      }
    }
    return plain;
  }

  deleteObject(storageKey: string, legacyFallbackName?: string): boolean {
    let deleted = false;
    const resolved = this.resolveSafePath(storageKey);
    if (resolved && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
        deleted = true;
      } catch {
        // ignore
      }
    }
    if (legacyFallbackName) {
      const legacyDir = resolveLegacyUploadsDir();
      const legacyResolved = path.resolve(legacyDir, path.basename(legacyFallbackName));
      if (legacyResolved.startsWith(legacyDir + path.sep) && fs.existsSync(legacyResolved)) {
        try {
          fs.unlinkSync(legacyResolved);
          deleted = true;
        } catch {
          // ignore
        }
      }
    }
    return deleted;
  }

  reEncryptObject(params: {
    storageKey: string;
    encrypted?: boolean;
    expectedSha256?: string;
  }): { updated: boolean; encrypted: boolean; sha256: string } {
    const plain = this.getObject({
      storageKey: params.storageKey,
      encrypted: params.encrypted,
      expectedSha256: params.expectedSha256,
      legacyFallbackName: params.storageKey,
    });
    if (!plain) {
      return { updated: false, encrypted: Boolean(params.encrypted), sha256: params.expectedSha256 || '' };
    }
    const sha256 = crypto.createHash('sha256').update(plain).digest('hex');
    const resolved = this.resolveSafePath(params.storageKey);
    if (!resolved) {
      return { updated: false, encrypted: Boolean(params.encrypted), sha256 };
    }
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
    }
    const { data, encrypted } = encryptBufferIfEnabled(plain);
    const tmpPath = `${resolved}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, data, { mode: 0o600 });
    fs.renameSync(tmpPath, resolved);
    return { updated: true, encrypted, sha256 };
  }

  signDownloadUrl(params: {
    uploadId: string;
    tenantId: string;
    ttlSeconds?: number;
  }): { url: string; expiresAt: string; exp: number } {
    const defaultTtl = Math.max(30, Math.min(3600, Number(process.env.UPLOAD_SIGNING_TTL_SECONDS || 300) || 300));
    const ttl = Math.max(15, Math.min(3600, Math.floor(params.ttlSeconds ?? defaultTtl)));
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const sig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(`upload:${params.uploadId}:${params.tenantId}:${exp}`)
      .digest('base64url');
    return {
      url: `/api/uploads/${encodeURIComponent(params.uploadId)}?exp=${exp}&sig=${encodeURIComponent(sig)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
      exp,
    };
  }

  verifySignedDownload(params: {
    uploadId: string;
    tenantId: string;
    expRaw: string;
    sigRaw: string;
  }): { ok: true } | { ok: false; error: string } {
    const exp = Number(params.expRaw);
    if (!Number.isInteger(exp) || exp <= 0) {
      return { ok: false, error: 'Malformed signed download expiry.' };
    }
    if (Math.floor(Date.now() / 1000) > exp) {
      return { ok: false, error: 'Signed download URL has expired.' };
    }
    if (!params.sigRaw) {
      return { ok: false, error: 'Missing signed download signature.' };
    }
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(`upload:${params.uploadId}:${params.tenantId}:${exp}`)
      .digest('base64url');
    const a = Buffer.from(params.sigRaw, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, error: 'Invalid signed download signature.' };
    }
    return { ok: true };
  }

  checkHealth(): { ok: boolean; driver: string; writable: boolean; error?: string } {
    try {
      const root = this.ensureRoot();
      fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true, driver: this.driverName, writable: true };
    } catch (err) {
      return {
        ok: false,
        driver: this.driverName,
        writable: false,
        error: err instanceof Error ? err.message : 'Object storage directory is not writable.',
      };
    }
  }
}

export const objectStorage: ObjectStorageProvider = new PrivateDiskObjectStorage();
