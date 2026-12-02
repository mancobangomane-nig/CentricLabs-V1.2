export type OfflineItemStatus = 'pending' | 'retrying' | 'conflict' | 'failed';

export interface QueuedRequest {
  id: string;
  label: string;
  url: string;
  method: string;
  body?: unknown;
  idempotencyKey: string;
  fingerprint: string;
  createdAt: string;
  expiresAt: string;
  attempts: number;
  lastAttemptAt?: string;
  status: OfflineItemStatus;
  error?: string;
}

const DB_NAME = 'CentricLabsOfflineDB';
const DB_VERSION = 1;
const STORE_KEYS = 'keys';
const STORE_QUEUES = 'queues';
export const OFFLINE_QUEUE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface EncryptedQueueEnvelope {
  scopeKey: string;
  iv: Uint8Array;
  ciphertext: Uint8Array;
  updatedAt: string;
}

const memoryQueueFallback = new Map<string, QueuedRequest[]>();

function scopeKeyFor(tenantId: string, userId: string): string {
  return `${tenantId}:${userId}`;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function computeOperationFingerprint(method: string, url: string, body?: unknown): string {
  const m = method.trim().toUpperCase();
  const payload = body === undefined ? '' : stableStringify(body);
  return `${m}|${url}|${payload}`;
}

export function removeLegacyLocalStorageQueue(userId?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (userId) {
      localStorage.removeItem(`cl_offline_queue_${userId}`);
    }
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cl_offline_queue_')) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage access issues
  }
}

function hasEncryptedIdbSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.indexedDB !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.subtle !== 'undefined'
  );
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS);
      }
      if (!db.objectStoreNames.contains(STORE_QUEUES)) {
        db.createObjectStore(STORE_QUEUES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  });
}

function idbPut(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('IndexedDB write failed'));
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('IndexedDB delete failed'));
  });
}

function idbClearStore(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('IndexedDB clear failed'));
  });
}

async function getOrCreateScopedKey(db: IDBDatabase, scopeKey: string): Promise<CryptoKey> {
  const existing = await idbGet<CryptoKey>(db, STORE_KEYS, scopeKey);
  if (existing) return existing;

  const key = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );
  await idbPut(db, STORE_KEYS, scopeKey, key);
  return key;
}

function buildAad(tenantId: string, userId: string): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(`${tenantId}|${userId}`);
  const buffer = new ArrayBuffer(bytes.byteLength);
  const view = new Uint8Array(buffer);
  view.set(bytes);
  return view;
}

function pruneExpiredItems(items: QueuedRequest[]): { active: QueuedRequest[]; expiredCount: number } {
  const now = Date.now();
  const active: QueuedRequest[] = [];
  let expiredCount = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.url !== 'string') {
      continue;
    }
    const expMs = Date.parse(item.expiresAt || '');
    if (Number.isFinite(expMs) && expMs <= now) {
      expiredCount += 1;
      continue;
    }
    active.push(item);
  }
  return { active, expiredCount };
}

export async function loadEncryptedOfflineQueue(
  tenantId: string,
  userId: string
): Promise<{ items: QueuedRequest[]; expiredCount: number }> {
  removeLegacyLocalStorageQueue(userId);
  if (!tenantId || !userId) return { items: [], expiredCount: 0 };

  const scopeKey = scopeKeyFor(tenantId, userId);

  if (!hasEncryptedIdbSupport()) {
    const mem = memoryQueueFallback.get(scopeKey) || [];
    const { active, expiredCount } = pruneExpiredItems(mem);
    if (expiredCount > 0) memoryQueueFallback.set(scopeKey, active);
    return { items: active, expiredCount };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    const envelope = await idbGet<EncryptedQueueEnvelope>(db, STORE_QUEUES, scopeKey);
    if (!envelope) {
      return { items: [], expiredCount: 0 };
    }

    const key = await idbGet<CryptoKey>(db, STORE_KEYS, scopeKey);
    if (!key) {
      await idbDelete(db, STORE_QUEUES, scopeKey);
      return { items: [], expiredCount: 0 };
    }

    const iv = new Uint8Array(envelope.iv);
    const ciphertext = new Uint8Array(envelope.ciphertext);
    const decrypted = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: buildAad(tenantId, userId),
      },
      key,
      ciphertext
    );

    const parsed = JSON.parse(new TextDecoder().decode(decrypted));
    const list: QueuedRequest[] = Array.isArray(parsed) ? parsed : [];
    const { active, expiredCount } = pruneExpiredItems(list);
    if (expiredCount > 0) {
      await saveEncryptedOfflineQueue(tenantId, userId, active);
    }
    return { items: active, expiredCount };
  } catch {
    // Decryption or parse failure: never leak or keep corrupt queue data
    if (db) {
      try {
        await idbDelete(db, STORE_QUEUES, scopeKey);
      } catch {
        // ignore cleanup error
      }
    }
    return { items: [], expiredCount: 0 };
  } finally {
    db?.close();
  }
}

export async function saveEncryptedOfflineQueue(
  tenantId: string,
  userId: string,
  items: QueuedRequest[]
): Promise<void> {
  removeLegacyLocalStorageQueue(userId);
  if (!tenantId || !userId) return;

  const scopeKey = scopeKeyFor(tenantId, userId);
  const { active } = pruneExpiredItems(items);

  if (!hasEncryptedIdbSupport()) {
    if (active.length === 0) {
      memoryQueueFallback.delete(scopeKey);
    } else {
      memoryQueueFallback.set(scopeKey, active);
    }
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    if (active.length === 0) {
      await idbDelete(db, STORE_QUEUES, scopeKey);
      return;
    }

    const key = await getOrCreateScopedKey(db, scopeKey);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(active));
    const cipherBuf = await window.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: buildAad(tenantId, userId),
      },
      key,
      plaintext
    );

    const envelope: EncryptedQueueEnvelope = {
      scopeKey,
      iv,
      ciphertext: new Uint8Array(cipherBuf),
      updatedAt: new Date().toISOString(),
    };
    await idbPut(db, STORE_QUEUES, scopeKey, envelope);
  } catch {
    // Fallback to session memory only (never localStorage)
    memoryQueueFallback.set(scopeKey, active);
  } finally {
    db?.close();
  }
}

export async function clearOfflineQueueForIdentity(tenantId: string, userId: string): Promise<void> {
  removeLegacyLocalStorageQueue(userId);
  if (!tenantId || !userId) return;
  const scopeKey = scopeKeyFor(tenantId, userId);
  memoryQueueFallback.delete(scopeKey);

  if (!hasEncryptedIdbSupport()) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    await idbDelete(db, STORE_QUEUES, scopeKey);
    await idbDelete(db, STORE_KEYS, scopeKey);
  } catch {
    // ignore cleanup error
  } finally {
    db?.close();
  }
}

export async function clearAllOfflineQueues(): Promise<void> {
  removeLegacyLocalStorageQueue();
  memoryQueueFallback.clear();

  if (!hasEncryptedIdbSupport()) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openOfflineDb();
    await idbClearStore(db, STORE_QUEUES);
    await idbClearStore(db, STORE_KEYS);
  } catch {
    // ignore cleanup error
  } finally {
    db?.close();
  }
}
