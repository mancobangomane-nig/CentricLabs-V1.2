import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import compression from 'compression';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildTotpOtpauthUri,
  clearSessionCookie,
  createRateLimiter,
  decodeAndValidateBase64,
  DecryptionError,
  decryptSensitiveValue,
  encryptSensitiveValue,
  generateBackupRecoveryCodes,
  generateTotpSecret,
  getEncryptionStatus,
  hashOneTimeToken,
  hashPassword,
  isAiStudioIframeRequest,
  isAiStudioPreviewOrigin,
  isEncryptionAtRestEnabled,
  isValidEmail,
  isValidISODate,
  needsPasswordRehash,
  normalizeRecoveryCode,
  parseBoundedNumber,
  parseCookies,
  sanitizeMultilineText,
  sanitizeText,
  scrubObject,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signMfaChallengeToken,
  signSessionToken,
  validatePasswordPolicy,
  validateSecurityConfiguration,
  validateUploadedFile,
  verifyDummyPassword,
  verifyMfaChallengeToken,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './server/security.ts';
import {
  addDeletionRequest,
  addTeamUserToTenant,
  anonymizeOrDeleteCustomerRecord,
  appendAuditLog,
  bumpUserTokenVersion,
  cleanupOrphanedUploads,
  consumeEmailVerificationToken,
  consumePasswordResetToken,
  createEmailVerificationToken,
  createPasswordResetToken,
  createUserAccount,
  createUserSession,
  deleteTenantWorkspace,
  deleteUserAccountById,
  findUserByEmail,
  findUserById,
  getActiveSession,
  getIdempotentResponse,
  getTenantWorkspace,
  getUploadForTenant,
  listTenantUsers,
  listUploadsForTenant,
  listUserSessions,
  loadDb,
  removeTeamMember,
  revokeAllUserSessions,
  revokeSessionById,
  rotateEncryptionKeys,
  runTenantTransaction,
  saveIdempotentResponse,
  saveUploadedFile,
  setTeamMemberActive,
  touchUserSession,
  updateTeamMemberRole,
  updateTenantWorkspace,
  updateUserConsent,
  updateUserRecord,
  validateUploadReference,
  type StoredUserRecord,
} from './server/repo.ts';
import {
  canAccessUploadPurpose,
  canPerform,
  canUploadForPurpose,
  deriveDocumentStatus,
  getPdfSettings,
  getPriceOverridePolicy,
  isSupplierTaxInvoiceEligible,
  isWorkspaceOnboardingReady,
  serializeWorkspaceForRole,
} from './server/permissions.ts';
import { mailer } from './server/mailer.ts';
import { generateDocumentPdfBuffer } from './server/pdf.ts';
import {
  SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS,
  calcDocumentTotals,
  centsToRands,
  computeProductValuationCents,
  consumeStockForValuation,
  getDocumentBalance,
  getInvoiceCreditSummary,
  resolveLineVatTreatment,
  roundHalfUpCents,
  roundMoney,
  sumCents,
} from './shared/money.ts';
import {
  addDaysToISO,
  countSAWorkingDays,
  getTodayISO,
  nowSASTTimestamp,
} from './shared/dates.ts';
import {
  formatSAPhone,
  isOneOf,
  isValidBankAccountNumber,
  isValidBranchCode,
  isValidEAN13,
  isValidSAPhone,
  isValidSARegNumber,
  isValidSAVatNumber,
} from './shared/validators.ts';
import { POLICY_VERSION } from './src/data/legalPolicies.ts';
import type {
  AuthUser,
  Customer,
  DeliveryStatus,
  DocumentPayment,
  EmailMessage,
  Expense,
  ExpenseApprovalStatus,
  ExpenseCategory,
  FifoLot,
  GoodsReceivedNote,
  HRDocType,
  HRDocument,
  InventoryLocation,
  LeaveRequest,
  LeaveType,
  LineItem,
  PaymentMethod,
  Product,
  PurchaseOrder,
  QuoteInvoice,
  StaffMember,
  StockAdjustmentRequest,
  StockMovement,
  StockValuationMethod,
  Stocktake,
  SubscriptionPlanId,
  Supplier,
  TimeEntry,
  UploadPurpose,
  UserRole,
  VatTreatment,
  VoidDisposition,
} from './src/types/index.ts';

const PORT = Number(process.env.PORT) || 3000;
const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['Rent', 'Stock', 'Fuel', 'Data', 'Salaries', 'Marketing'];
const LEAVE_TYPES: readonly LeaveType[] = ['Annual', 'Sick', 'Family Responsibility'];
const PAYMENT_METHODS: readonly PaymentMethod[] = ['Cash', 'EFT', 'Card', 'SnapScan', 'Yoco', 'PayFast'];
const HR_DOC_TYPES: readonly HRDocType[] = ['ID Copy', 'Employment Contract', 'Payslip'];
const UPLOAD_PURPOSES: readonly UploadPurpose[] = ['hr-doc', 'receipt', 'product-photo', 'logo'];
const ROLES: readonly UserRole[] = ['owner', 'staff', 'accountant'];
const PLANS: readonly SubscriptionPlanId[] = ['starter', 'growth', 'pro'];
const VAT_TREATMENTS: readonly VatTreatment[] = ['standard', 'zero_rated', 'exempt', 'non_vatable'];
const DELIVERY_STATUSES: readonly DeliveryStatus[] = ['Not Sent', 'Sent', 'Delivered', 'Returned', 'Partially Returned'];
const VOID_DISPOSITIONS: readonly VoidDisposition[] = [
  'cancelled',
  'goods_returned',
  'not_dispatched',
  'partial_returned',
  'refund_issued',
  'credit_note_issued',
];
const STOCK_VALUATION_METHODS: readonly StockValuationMethod[] = ['weighted_average', 'fifo'];

interface AuthenticatedRequest extends Request {
  auth?: {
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
  };
  requestId?: string;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function toAuthUser(u: StoredUserRecord): AuthUser {
  const acceptedVersion = u.consent?.policyVersion;
  const needsPolicyReconsent = Boolean(u.consent && acceptedVersion && acceptedVersion !== POLICY_VERSION);
  return {
    id: u.id,
    tenantId: u.tenantId,
    name: u.name,
    email: u.email,
    role: u.role,
    title: u.title,
    phone: u.phone,
    mustChangePassword: Boolean(u.mustChangePassword),
    emailVerified: u.emailVerified !== false,
    mfaEnabled: Boolean(u.mfaEnabled),
    mfaBackupCodesRemaining: u.mfaBackupCodeHashes?.length || 0,
    needsPolicyReconsent,
    consent: u.consent,
  };
}

function getAllowedOrigins(): Set<string> {
  const isProd = process.env.NODE_ENV === 'production';
  const set = new Set<string>();
  const addUrlOrigin = (raw?: string) => {
    if (!raw) return;
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        set.add(new URL(trimmed).origin);
      } catch {
        if (/^https?:\/\/[^/\s]+$/.test(trimmed)) set.add(trimmed);
      }
    }
  };
  addUrlOrigin(process.env.APP_URL);
  addUrlOrigin(process.env.ALLOWED_ORIGINS);
  if (!isProd) {
    set.add(`http://localhost:${PORT}`);
    set.add(`http://127.0.0.1:${PORT}`);
    set.add('http://localhost:5173');
    set.add('http://127.0.0.1:5173');
  }
  return set;
}

function buildFrameAncestors(req: Request): string {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = ["'self'"];
  const raw = (process.env.FRAME_ANCESTORS || '').trim();
  const aiStudio = isAiStudioIframeRequest(req);
  if (raw && !(aiStudio && raw === "'self'")) {
    for (const item of raw.split(/[\s,]+/)) {
      const cleaned = item.trim();
      if (cleaned && cleaned !== '*' && !cleaned.includes('*.*.')) {
        parts.push(cleaned);
      }
    }
  } else if (!isProd || aiStudio) {
    parts.push('https://*.ai.studio', 'https://aistudio.google.com');
  }
  return Array.from(new Set(parts)).join(' ');
}

function formatSeqNumber(prefix: string | undefined, fallbackPrefix: string, num: number): string {
  const clean = (prefix || fallbackPrefix).replace(/[^A-Za-z0-9-]/g, '').toUpperCase() || fallbackPrefix;
  return `${clean}-${String(num).padStart(3, '0')}`;
}

function allocateUniqueSeqNumber(
  existingNumbers: Iterable<string>,
  prefix: string | undefined,
  fallbackPrefix: string,
  startNum: number
): { number: string; nextCounter: number } {
  const used = new Set<string>();
  for (const n of existingNumbers) {
    if (n) used.add(n.toUpperCase());
  }
  let counter = Math.max(1, Math.floor(startNum));
  let candidate = formatSeqNumber(prefix, fallbackPrefix, counter);
  while (used.has(candidate.toUpperCase())) {
    counter += 1;
    candidate = formatSeqNumber(prefix, fallbackPrefix, counter);
  }
  return { number: candidate, nextCounter: counter + 1 };
}

function getPrimaryLocationId(ws: NonNullable<ReturnType<typeof getTenantWorkspace>>): string {
  const locs = ws.locations || [];
  return (locs.find((l) => l.isDefault) || locs[0])?.id || 'loc-main';
}

function resolveUploadBuffer(url: string | undefined, tenantId: string): Buffer | undefined {
  if (!url) return undefined;
  const m = /^\/api\/uploads\/(upl-[0-9a-f-]+)$/i.exec(url.trim());
  if (!m?.[1]) return undefined;
  try {
    return getUploadForTenant(m[1], tenantId)?.buffer;
  } catch {
    return undefined;
  }
}

class HttpRouteError extends Error {
  status: number;
  payload: Record<string, unknown>;
  constructor(status: number, error: string, extra?: Record<string, unknown>) {
    super(error);
    this.status = status;
    this.payload = { error, ...(extra || {}) };
  }
}

function asyncHandler<T extends Request = Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as T, res, next)).catch(next);
  };
}

export function createApp() {
  const isProd = process.env.NODE_ENV === 'production';
  const app = express();
  const trustHops = Math.max(0, Number(process.env.TRUST_PROXY_HOPS ?? 1) || 0);
  app.set('trust proxy', trustHops);
  app.disable('x-powered-by');

  app.use(compression());

  // Request ID & safe minimal request logging (no bodies, tokens, or PII)
  app.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : '';
    const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api') && process.env.NODE_ENV !== 'test' && process.env.VITEST !== 'true') {
        const ms = Date.now() - start;
        console.info(`[${requestId}] ${req.method} ${req.path} -> ${res.statusCode} (${ms}ms)`);
      }
    });
    next();
  });

  // Security headers + CSP + /api no-store
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const scriptSrc = isProd ? "script-src 'self'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const frameAncestors = buildFrameAncestors(req);
    const csp = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      `frame-ancestors ${frameAncestors}`,
    ].join('; ');
    res.setHeader('Content-Security-Policy', csp);

    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('Pragma', 'no-cache');
    } else if (req.path.startsWith('/assets/backgrounds/') || req.path === '/logo.svg') {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
    next();
  });

  // Body size limits: 3.5 MB only for /api/uploads, 100 KB everywhere else
  const uploadJsonParser = express.json({ limit: '3.5mb' });
  const defaultJsonParser = express.json({ limit: '100kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/uploads') {
      uploadJsonParser(req, res, next);
    } else {
      defaultJsonParser(req, res, next);
    }
  });

  // Prototype pollution & operator scrubber
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.body && typeof req.body === 'object') {
      req.body = scrubObject(req.body);
    }
    next();
  });

  // Strict CORS & Origin verification for /api
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const allowed = getAllowedOrigins();
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const sameHostOrigin = req.headers.host
      ? `${req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https') ? 'https' : 'http'}://${req.headers.host}`
      : '';
    const originAllowed = Boolean(
      rawOrigin &&
        (allowed.has(rawOrigin) ||
          isAiStudioPreviewOrigin(rawOrigin) ||
          (sameHostOrigin && rawOrigin.toLowerCase() === sameHostOrigin.toLowerCase()))
    );

    if (rawOrigin && originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', rawOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Idempotency-Key, X-Request-Id');
    }

    if (req.method === 'OPTIONS') {
      if (!rawOrigin || originAllowed) {
        res.status(204).end();
      } else {
        res.status(403).json({ error: 'Forbidden: untrusted CORS origin.' });
      }
      return;
    }

    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      return next();
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (secFetchSite === 'cross-site') {
      res.status(403).json({ error: 'Forbidden: cross-site request rejected.' });
      return;
    }

    if (rawOrigin) {
      if (originAllowed || secFetchSite === 'same-origin') {
        return next();
      }
      res.status(403).json({ error: 'Forbidden: untrusted request origin.' });
      return;
    }

    if (secFetchSite === 'same-origin') {
      return next();
    }

    res.status(403).json({ error: 'Forbidden: missing or cross-site origin verification.' });
  });

  // Rate limiters
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'login',
    secondaryExtractor: (req) => String((req.body as { email?: unknown })?.email || ''),
    secondaryMaxRequests: 8,
    exponentialLockout: true,
  });

  const signupTeamLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    keyPrefix: 'signup-team',
  });

  const forgotPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 6,
    keyPrefix: 'forgot-pw',
    secondaryExtractor: (req) => String((req.body as { email?: unknown })?.email || ''),
    secondaryMaxRequests: 4,
  });

  const apiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    keyPrefix: 'api',
  });
  app.use('/api', apiLimiter);

  function issueSessionForUser(
    req: Request,
    res: Response,
    user: StoredUserRecord
  ): { sessionId: string; token: string } {
    const sess = createUserSession({
      userId: user.id,
      tenantId: user.tenantId,
      ip: getClientIp(req),
      userAgent: sanitizeText(req.headers['user-agent'] || '', 200) || 'Browser session',
    });
    const token = signSessionToken({
      sessionId: sess.id,
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      name: user.name,
      title: user.title,
      tokenVersion: user.tokenVersion || 1,
    });
    setSessionCookie(req, res, token);
    return { sessionId: sess.id, token };
  }

  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const session = verifySessionToken(token);
    if (!session) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Your session has expired due to timeout. Please sign in again.' });
      return;
    }

    const activeSess = getActiveSession(session.sessionId);
    if (!activeSess || activeSess.userId !== session.userId || activeSess.tenantId !== session.tenantId) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Your session was revoked or has expired. Please sign in again.' });
      return;
    }

    const dbUser = findUserById(session.userId);
    if (
      !dbUser ||
      !dbUser.active ||
      dbUser.tenantId !== session.tenantId ||
      (dbUser.tokenVersion || 1) !== session.tokenVersion
    ) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Session invalidated. Please sign in again.' });
      return;
    }

    touchUserSession(session.sessionId);

    req.auth = {
      sessionId: session.sessionId,
      userId: dbUser.id,
      tenantId: dbUser.tenantId,
      role: dbUser.role,
      email: dbUser.email,
      name: dbUser.name,
      title: dbUser.title,
      tokenVersion: dbUser.tokenVersion,
      iat: session.iat,
      lastActivity: session.lastActivity,
    };

    // Sliding idle timeout + token rotation every 5 minutes
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - session.lastActivity >= 300) {
      const refreshed = signSessionToken(
        {
          sessionId: session.sessionId,
          userId: dbUser.id,
          tenantId: dbUser.tenantId,
          role: dbUser.role,
          email: dbUser.email,
          name: dbUser.name,
          title: dbUser.title,
          tokenVersion: dbUser.tokenVersion,
        },
        session.iat
      );
      setSessionCookie(req, res, refreshed);
    }

    next();
  };

  function checkIdempotency(req: AuthenticatedRequest, res: Response): string | null {
    const rawKey = req.headers['x-idempotency-key'];
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key || !req.auth) return null;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return null;
    const hit = getIdempotentResponse(req.auth.tenantId, req.method, req.path, key);
    if (hit) {
      res.status(hit.statusCode).json(hit.body);
      return '__REPLAYED__';
    }
    return key;
  }

  function sendWithIdempotency(
    req: AuthenticatedRequest,
    res: Response,
    idemKey: string | null,
    statusCode: number,
    body: unknown
  ) {
    if (idemKey && idemKey !== '__REPLAYED__' && req.auth && statusCode >= 200 && statusCode < 500) {
      saveIdempotentResponse(req.auth.tenantId, req.method, req.path, idemKey, statusCode, body);
    }
    res.status(statusCode).json(body);
  }

  // Health & Public Meta
  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, status: 'healthy', timestamp: new Date().toISOString() });
  });

  app.get('/api/meta', (_req: Request, res: Response) => {
    const enc = getEncryptionStatus();
    res.json({
      demo: process.env.SEED_DEMO === 'true',
      mailConfigured: mailer.isConfigured(),
      policyVersion: POLICY_VERSION,
      encryptionAtRest: isEncryptionAtRestEnabled(),
      encryption: {
        enabled: enc.enabled,
        mandatory: enc.mandatory,
        activeKeyId: enc.activeKeyId,
      },
    });
  });

  // Auth Routes
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = findUserById(req.auth!.userId);
    if (!user) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    res.json({ user: toAuthUser(user) });
  });

  app.post('/api/auth/login', loginLimiter, asyncHandler(async (req: Request, res: Response) => {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const ip = getClientIp(req);

    if (!isValidEmail(email) || !password || password.length > 128) {
      res.status(400).json({ error: 'Please enter a valid email address and password.' });
      return;
    }

    const user = findUserByEmail(email);
    if (!user) {
      await verifyDummyPassword(password);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        details: 'Incorrect password attempt',
        ip,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!user.active) {
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'auth.login_blocked_inactive',
        entityType: 'user',
        entityId: user.id,
        ip,
      });
      res.status(403).json({ error: 'Your account has been deactivated. Contact your workspace owner.' });
      return;
    }

    if (mailer.isConfigured() && user.emailVerified === false) {
      res.status(403).json({
        error: 'Please verify your email address before signing in. Check your inbox for the verification link.',
      });
      return;
    }

    if (needsPasswordRehash(user.passwordHash)) {
      const upgradedHash = await hashPassword(password);
      updateUserRecord(user.id, (u) => ({ ...u, passwordHash: upgradedHash }));
    }

    if (user.mfaEnabled && user.mfaSecretEnc) {
      const mfaChallengeToken = signMfaChallengeToken(user.id, user.tenantId, user.tokenVersion || 1);
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'auth.mfa_challenge_issued',
        entityType: 'user',
        entityId: user.id,
        ip,
      });
      res.json({
        mfaRequired: true,
        mfaChallengeToken,
      });
      return;
    }

    loginLimiter.reset(req, email);
    issueSessionForUser(req, res, user);

    appendAuditLog(user.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: 'auth.login_success',
      entityType: 'user',
      entityId: user.id,
      ip,
    });

    res.json({ user: toAuthUser(user) });
  }));

  app.post('/api/auth/mfa/verify-login', loginLimiter, (req: Request, res: Response) => {
    const challengeToken = typeof req.body?.mfaChallengeToken === 'string' ? req.body.mfaChallengeToken.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const ip = getClientIp(req);

    const parsed = verifyMfaChallengeToken(challengeToken);
    if (!parsed) {
      res.status(401).json({ error: 'MFA challenge expired or invalid. Please sign in again.' });
      return;
    }

    const user = findUserById(parsed.userId);
    if (
      !user ||
      !user.active ||
      user.tenantId !== parsed.tenantId ||
      (user.tokenVersion || 1) !== parsed.tokenVersion ||
      !user.mfaEnabled ||
      !user.mfaSecretEnc
    ) {
      res.status(401).json({ error: 'MFA challenge is no longer valid.' });
      return;
    }

    const secret = (() => {
      try {
        return user.mfaSecretEnc ? decryptSensitiveValue(user.mfaSecretEnc) : '';
      } catch {
        return '';
      }
    })();
    if (!secret) {
      res.status(500).json({ error: 'Unable to verify authenticator configuration.' });
      return;
    }

    const totpCheck = verifyTotpCode(secret, code, user.mfaLastStep);
    let updatedUser = user;
    if (totpCheck.valid) {
      updatedUser =
        updateUserRecord(user.id, (u) => ({
          ...u,
          mfaLastStep: totpCheck.step,
        })) || user;
    } else {
      const normalized = normalizeRecoveryCode(code);
      const codeHash = normalized.length >= 8 ? hashOneTimeToken(normalized) : '';
      const existingHashes = user.mfaBackupCodeHashes || [];
      const matchIdx = codeHash ? existingHashes.indexOf(codeHash) : -1;
      if (matchIdx === -1) {
        appendAuditLog(user.tenantId, {
          actorUserId: user.id,
          actorEmail: user.email,
          actorName: user.name,
          action: 'auth.mfa_login_failed',
          entityType: 'user',
          entityId: user.id,
          ip,
        });
        res.status(401).json({ error: 'Invalid authenticator or backup recovery code.' });
        return;
      }
      const nextHashes = existingHashes.filter((_, i) => i !== matchIdx);
      updatedUser =
        updateUserRecord(user.id, (u) => ({
          ...u,
          mfaBackupCodeHashes: nextHashes,
        })) || user;
    }

    loginLimiter.reset(req, updatedUser.email);
    issueSessionForUser(req, res, updatedUser);

    appendAuditLog(updatedUser.tenantId, {
      actorUserId: updatedUser.id,
      actorEmail: updatedUser.email,
      actorName: updatedUser.name,
      action: 'auth.mfa_login_success',
      entityType: 'user',
      entityId: updatedUser.id,
      ip,
    });

    res.json({ user: toAuthUser(updatedUser) });
  });

  app.post('/api/auth/mfa/setup', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = findUserById(req.auth!.userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const secret = generateTotpSecret();
    const pendingEnc = encryptSensitiveValue(secret);
    updateUserRecord(user.id, (u) => ({
      ...u,
      mfaPendingSecretEnc: pendingEnc,
    }));

    appendAuditLog(user.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: 'auth.mfa_setup_initiated',
      entityType: 'user',
      entityId: user.id,
      ip: getClientIp(req),
    });

    res.json({
      secret,
      otpauthUri: buildTotpOtpauthUri(secret, user.email),
    });
  });

  app.post('/api/auth/mfa/enable', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const user = findUserById(req.auth!.userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (!user.mfaPendingSecretEnc) {
      res.status(400).json({ error: 'Start MFA setup first to generate an authenticator key.' });
      return;
    }
    const pendingSecret = decryptSensitiveValue(user.mfaPendingSecretEnc);
    const totpCheck = verifyTotpCode(pendingSecret, code);
    if (!totpCheck.valid) {
      res.status(400).json({ error: 'The 6-digit authenticator code did not match. Check your device clock and try again.' });
      return;
    }

    const { plainCodes, codeHashes } = generateBackupRecoveryCodes(8);
    const secretEnc = encryptSensitiveValue(pendingSecret);
    const updated = updateUserRecord(user.id, (u) => ({
      ...u,
      mfaEnabled: true,
      mfaSecretEnc: secretEnc,
      mfaPendingSecretEnc: undefined,
      mfaLastStep: totpCheck.step,
      mfaBackupCodeHashes: codeHashes,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));
    if (!updated) {
      res.status(500).json({ error: 'Could not enable MFA.' });
      return;
    }

    revokeAllUserSessions(updated.id);
    issueSessionForUser(req, res, updated);

    appendAuditLog(updated.tenantId, {
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorName: updated.name,
      action: 'auth.mfa_enabled',
      entityType: 'user',
      entityId: updated.id,
      ip: getClientIp(req),
    });

    res.json({ ok: true, user: toAuthUser(updated), backupCodes: plainCodes });
  }));

  app.post('/api/auth/mfa/disable', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const user = findUserById(req.auth!.userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    if (!user.mfaEnabled || !user.mfaSecretEnc) {
      res.status(400).json({ error: 'Two-factor authentication is not enabled on this account.' });
      return;
    }
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const secret = decryptSensitiveValue(user.mfaSecretEnc);
    const totpCheck = verifyTotpCode(secret, code, user.mfaLastStep);
    const recoveryHash = normalizeRecoveryCode(code).length >= 8 ? hashOneTimeToken(normalizeRecoveryCode(code)) : '';
    const backupMatch = Boolean(recoveryHash && (user.mfaBackupCodeHashes || []).includes(recoveryHash));
    if (!totpCheck.valid && !backupMatch) {
      res.status(400).json({ error: 'Valid 6-digit authenticator code or backup recovery code is required.' });
      return;
    }

    const updated = updateUserRecord(user.id, (u) => ({
      ...u,
      mfaEnabled: false,
      mfaSecretEnc: undefined,
      mfaPendingSecretEnc: undefined,
      mfaLastStep: undefined,
      mfaBackupCodeHashes: undefined,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));
    if (!updated) {
      res.status(500).json({ error: 'Could not disable MFA.' });
      return;
    }

    revokeAllUserSessions(updated.id);
    issueSessionForUser(req, res, updated);

    appendAuditLog(updated.tenantId, {
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorName: updated.name,
      action: 'auth.mfa_disabled',
      entityType: 'user',
      entityId: updated.id,
      ip: getClientIp(req),
    });

    res.json({ ok: true, user: toAuthUser(updated) });
  }));

  app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const sessions = listUserSessions(req.auth!.userId, req.auth!.sessionId);
    res.json({ sessions });
  });

  app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const id = sanitizeText(req.params.id, 80);
    if (!/^ses-[0-9a-f-]{36}$/i.test(id)) {
      res.status(400).json({ error: 'Invalid session identifier.' });
      return;
    }
    const revoked = revokeSessionById(id, req.auth!.userId);
    if (!revoked) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'auth.session_revoked',
      entityType: 'session',
      entityId: id,
      ip: getClientIp(req),
    });
    const signedOut = id === req.auth!.sessionId;
    if (signedOut) {
      clearSessionCookie(req, res);
    }
    res.json({ ok: true, signedOut });
  });

  app.post('/api/auth/sessions/revoke-others', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = findUserById(req.auth!.userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const revokedCount = revokeAllUserSessions(user.id, req.auth!.sessionId);
    // Rotate current session ID and token as well
    revokeSessionById(req.auth!.sessionId, user.id);
    const updated = updateUserRecord(user.id, (u) => ({ ...u, tokenVersion: (u.tokenVersion || 1) + 1 })) || user;
    issueSessionForUser(req, res, updated);

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'auth.other_sessions_revoked',
      entityType: 'user',
      entityId: req.auth!.userId,
      details: `Revoked ${revokedCount} other session(s)`,
      ip: getClientIp(req),
    });

    res.json({ ok: true, revokedCount });
  });

  app.post('/api/auth/signup', signupTeamLimiter, asyncHandler(async (req: Request, res: Response) => {
    const name = sanitizeText(req.body?.name, 100);
    const companyName = sanitizeText(req.body?.companyName, 140);
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const acceptedTerms = req.body?.acceptedTerms === true;
    const acceptedPrivacy = req.body?.acceptedPrivacy === true;
    const marketingOptIn = req.body?.marketingOptIn === true;

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!companyName || companyName.length < 2) {
      res.status(400).json({ error: 'Please enter your registered business or trading name.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid work email address.' });
      return;
    }
    if (rawPhone && !isValidSAPhone(rawPhone)) {
      res.status(400).json({ error: 'Please enter a valid South African phone number (e.g. +27 82 555 0101).' });
      return;
    }

    const pwCheck = validatePasswordPolicy(password);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }

    if (!acceptedTerms || !acceptedPrivacy) {
      res.status(400).json({ error: 'Please accept the Terms of Service and Privacy Policy to continue.' });
      return;
    }

    if (findUserByEmail(email)) {
      res.status(409).json({
        error: 'Unable to create workspace with that email address. Try signing in or using a different work email.',
      });
      return;
    }

    const passwordHash = await hashPassword(password);
    const mailActive = mailer.isConfigured();
    const now = new Date().toISOString();
    const ip = getClientIp(req);
    const ua = sanitizeText(req.headers['user-agent'] || '', 240);

    const user = createUserAccount({
      name,
      email,
      passwordHash,
      companyName,
      phone: rawPhone ? formatSAPhone(rawPhone) : '',
      emailVerified: !mailActive,
      consent: {
        acceptedTermsAt: now,
        acceptedPrivacyAt: now,
        policyVersion: POLICY_VERSION,
        marketingOptIn,
        ip,
        userAgent: ua,
      },
    });

    appendAuditLog(user.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: 'auth.workspace_created',
      entityType: 'workspace',
      entityId: user.tenantId,
      ip,
    });

    if (mailActive) {
      const verifyToken = createEmailVerificationToken(user.id);
      const baseUrl = (process.env.APP_URL || '').replace(/\/+$/, '') || `http://localhost:${PORT}`;
      const verifyUrl = `${baseUrl}/#/verify-email?token=${encodeURIComponent(verifyToken)}`;
      await mailer.sendMail({
        to: user.email,
        subject: 'Verify your CentricLabs SME Suite email address',
        text: `Hi ${user.name},\n\nWelcome to CentricLabs SME Suite.\n\nPlease verify your email address before signing in:\n${verifyUrl}\n\nThis link expires in 24 hours.\n`,
      });
      res.status(201).json({
        requiresEmailVerification: true,
        message: 'Workspace created. Please check your email for a verification link before signing in.',
      });
      return;
    }

    issueSessionForUser(req, res, user);

    res.status(201).json({ user: toAuthUser(user) });
  }));

  app.post('/api/auth/verify-email', asyncHandler(async (req: Request, res: Response) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken) {
      res.status(400).json({ error: 'Verification token is required.' });
      return;
    }
    const verifiedUser = consumeEmailVerificationToken(rawToken);
    if (!verifiedUser) {
      res.status(400).json({ error: 'Verification link is invalid or has expired.' });
      return;
    }
    appendAuditLog(verifiedUser.tenantId, {
      actorUserId: verifiedUser.id,
      actorEmail: verifiedUser.email,
      actorName: verifiedUser.name,
      action: 'auth.email_verified',
      entityType: 'user',
      entityId: verifiedUser.id,
      ip: getClientIp(req),
    });
    res.json({ ok: true, message: 'Email address verified. You may now sign in.' });
  }));

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res: Response) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token) {
      const session = verifySessionToken(token);
      if (session) {
        revokeSessionById(session.sessionId, session.userId);
        bumpUserTokenVersion(session.userId);
        appendAuditLog(session.tenantId, {
          actorUserId: session.userId,
          actorEmail: session.email,
          actorName: session.name,
          action: 'auth.logout',
          entityType: 'user',
          entityId: session.userId,
          ip: getClientIp(req),
        });
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const user = findUserById(req.auth!.userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const currentOk = await verifyPassword(currentPassword, user.passwordHash);
    if (!currentOk) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const pwCheck = validatePasswordPolicy(newPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'New password must differ from your current password.' });
      return;
    }

    const newHash = await hashPassword(newPassword);
    const updated = updateUserRecord(user.id, (u) => ({
      ...u,
      passwordHash: newHash,
      mustChangePassword: false,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));

    if (!updated) {
      res.status(500).json({ error: 'Could not update password.' });
      return;
    }

    revokeAllUserSessions(updated.id);
    issueSessionForUser(req, res, updated);

    appendAuditLog(updated.tenantId, {
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorName: updated.name,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: updated.id,
      ip: getClientIp(req),
    });

    res.json({ ok: true, user: toAuthUser(updated) });
  }));

  app.post('/api/auth/forgot-password', forgotPasswordLimiter, asyncHandler(async (req: Request, res: Response) => {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!mailer.isConfigured()) {
      res.status(503).json({
        configured: false,
        error:
          'Automated email reset is not configured on this server. Contact your workspace owner to reset your password.',
      });
      return;
    }

    const user = findUserByEmail(email);
    if (user && user.active) {
      const rawToken = createPasswordResetToken(user.id);
      const baseUrl = (process.env.APP_URL || '').replace(/\/+$/, '') || `http://localhost:${PORT}`;
      const resetUrl = `${baseUrl}/#/reset-password?token=${encodeURIComponent(rawToken)}`;
      await mailer.sendMail({
        to: user.email,
        subject: 'CentricLabs SME Suite — Password Reset Request',
        text: `Hi ${user.name},\n\nWe received a request to reset your password.\n\nUse this link within 1 hour to set a new password:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.\n`,
      });
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'auth.password_reset_requested',
        entityType: 'user',
        entityId: user.id,
        ip: getClientIp(req),
      });
    }

    res.json({
      ok: true,
      configured: true,
      message: 'If an active account matches that email, a reset link has been sent.',
    });
  }));

  app.post('/api/auth/reset-password', asyncHandler(async (req: Request, res: Response) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!rawToken) {
      res.status(400).json({ error: 'Reset token is required.' });
      return;
    }
    const pwCheck = validatePasswordPolicy(newPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    const targetUser = consumePasswordResetToken(rawToken);
    if (!targetUser) {
      res.status(400).json({ error: 'Password reset token is invalid or has expired.' });
      return;
    }

    const newHash = await hashPassword(newPassword);
    updateUserRecord(targetUser.id, (u) => ({
      ...u,
      passwordHash: newHash,
      mustChangePassword: false,
      emailVerified: true,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));
    revokeAllUserSessions(targetUser.id);

    appendAuditLog(targetUser.tenantId, {
      actorUserId: targetUser.id,
      actorEmail: targetUser.email,
      actorName: targetUser.name,
      action: 'auth.password_reset_completed',
      entityType: 'user',
      entityId: targetUser.id,
      ip: getClientIp(req),
    });

    res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
  }));

  // Workspace snapshot
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      res.status(404).json({ error: 'Tenant workspace not found.' });
      return;
    }
    res.json(serializeWorkspaceForRole(ws, req.auth!));
  });

  // Secure File Uploads (purpose-aware, quota-checked, extension+MIME+magic-byte+malware scanned)
  app.post('/api/uploads', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const purpose = req.body?.purpose;
    if (!isOneOf(purpose, UPLOAD_PURPOSES)) {
      res.status(400).json({ error: 'Upload purpose must be one of: hr-doc, receipt, product-photo, logo.' });
      return;
    }
    if (!canUploadForPurpose(req.auth!.role, purpose)) {
      res.status(403).json({ error: `Your role is not permitted to upload files for "${purpose}".` });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const fileName = sanitizeText(req.body?.fileName, 140) || 'document';
    const mimeType = sanitizeText(req.body?.mimeType, 80).toLowerCase();
    const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';

    const buffer = decodeAndValidateBase64(dataBase64);
    if (!buffer) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid or oversized base64 payload (2 MB limit).' });
      return;
    }

    const check = validateUploadedFile(mimeType, buffer, fileName);
    if (!check.ok) {
      sendWithIdempotency(req, res, idemKey, 400, { error: check.error });
      return;
    }

    // Trigger periodic orphan cleanup for this tenant before saving
    cleanupOrphanedUploads(req.auth!.tenantId);

    const saved = saveUploadedFile({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      purpose,
      mimeType,
      ext: check.ext,
      originalName: fileName,
      buffer,
    });
    if (!saved.ok) {
      sendWithIdempotency(req, res, idemKey, 413, { error: saved.error });
      return;
    }

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'upload.created',
      entityType: 'upload',
      entityId: saved.record.id,
      details: `${purpose}: ${saved.record.originalName} (${saved.record.sizeBytes} bytes)`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, {
      upload: {
        id: saved.record.id,
        url: `/api/uploads/${saved.record.id}`,
        purpose: saved.record.purpose,
        fileName: saved.record.originalName,
        sizeLabel: `${Math.max(1, Math.round(saved.record.sizeBytes / 1024))} KB`,
      },
    });
  });

  app.get('/api/uploads/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const id = sanitizeText(req.params.id, 80);
    if (!/^upl-[0-9a-f-]{36}$/i.test(id)) {
      res.status(400).json({ error: 'Invalid upload identifier.' });
      return;
    }

    let found: ReturnType<typeof getUploadForTenant>;
    try {
      found = getUploadForTenant(id, req.auth!.tenantId);
    } catch {
      res.status(500).json({ error: 'Encrypted file cannot be read.' });
      return;
    }
    if (!found) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    if (!canAccessUploadPurpose(req.auth!.role, found.record.purpose)) {
      res.status(403).json({ error: 'You are not authorised to access this file.' });
      return;
    }

    if (found.record.purpose === 'hr-doc' || found.record.purpose === 'receipt') {
      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'upload.accessed',
        entityType: 'upload',
        entityId: found.record.id,
        details: `${found.record.purpose}: ${found.record.originalName}`,
        ip: getClientIp(req),
      });
    }

    res.setHeader('Content-Type', found.record.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    const safeDownloadName = found.record.originalName.replace(/["\r\n]/g, '_');
    if (found.record.mimeType === 'application/pdf' || !found.record.mimeType.startsWith('image/')) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    }
    res.send(found.buffer);
  });

  // Customers (with dedupe warnings + address + VAT number)
  app.post('/api/customers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'customers', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const name = sanitizeText(req.body?.name, 100);
    const company = sanitizeText(req.body?.company, 140);
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const address = sanitizeText(req.body?.address, 260);
    const vatNumber = sanitizeText(req.body?.vatNumber, 20).replace(/\s+/g, '');
    const vatRegistered =
      typeof req.body?.vatRegistered === 'boolean'
        ? req.body.vatRegistered
        : vatNumber
        ? true
        : undefined;
    const notes = sanitizeMultilineText(req.body?.notes, 500);

    if (!name) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Customer contact name is required.' });
      return;
    }
    if (!rawPhone || !isValidSAPhone(rawPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please provide a valid South African phone number.' });
      return;
    }
    if (email && !isValidEmail(email)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid customer email address.' });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA VAT numbers must be 10 digits starting with 4.' });
      return;
    }

    const phone = formatSAPhone(rawPhone);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const warnings: string[] = [];
    if (ws) {
      const normalizedDigits = phone.replace(/\D/g, '');
      const dupPhone = ws.customers.find((c) => c.phone.replace(/\D/g, '') === normalizedDigits);
      const dupEmail = email ? ws.customers.find((c) => c.email.toLowerCase() === email) : undefined;
      if (dupEmail) warnings.push(`Another customer (${dupEmail.name}) already uses ${email}.`);
      if (dupPhone) warnings.push(`Another customer (${dupPhone.name}) already uses ${phone}.`);
    }

    const created: Customer = {
      id: `cus-${crypto.randomUUID()}`,
      name,
      company,
      phone,
      email,
      address: address || undefined,
      vatNumber: vatRegistered === false ? undefined : vatNumber || undefined,
      vatRegistered,
      notes,
      createdAt: getTodayISO(),
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      customers: [created, ...curr.customers],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'customer.created',
      entityType: 'customer',
      entityId: created.id,
      details: `${created.name}${created.company ? ` (${created.company})` : ''}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { customer: created, warnings });
  });

  app.put('/api/customers/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'customers', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.customers.find((c) => c.id === id);
    if (!existing) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Customer not found.' });
      return;
    }

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 100) : existing.name;
    const company = req.body?.company !== undefined ? sanitizeText(req.body.company, 140) : existing.company;
    const rawPhone = req.body?.phone !== undefined ? sanitizeText(req.body.phone, 32) : existing.phone;
    const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : existing.email;
    const address =
      req.body?.address !== undefined ? sanitizeText(req.body.address, 260) : existing.address || '';
    const vatNumber =
      req.body?.vatNumber !== undefined
        ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, '')
        : existing.vatNumber || '';
    const vatRegistered =
      typeof req.body?.vatRegistered === 'boolean'
        ? req.body.vatRegistered
        : vatNumber
        ? true
        : existing.vatRegistered;
    const notes = req.body?.notes !== undefined ? sanitizeMultilineText(req.body.notes, 500) : existing.notes;

    if (!name) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Customer contact name is required.' });
      return;
    }
    if (!rawPhone || !isValidSAPhone(rawPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please provide a valid South African phone number.' });
      return;
    }
    if (email && !isValidEmail(email)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid customer email address.' });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA VAT numbers must be 10 digits starting with 4.' });
      return;
    }

    const updated: Customer = {
      ...existing,
      name,
      company,
      phone: formatSAPhone(rawPhone),
      email,
      address: address || undefined,
      vatNumber: vatRegistered === false ? undefined : vatNumber || undefined,
      vatRegistered,
      notes,
    };

    const warnings: string[] = [];
    if (ws) {
      const normalizedDigits = updated.phone.replace(/\D/g, '');
      const dupPhone = ws.customers.find(
        (c) => c.id !== id && c.phone.replace(/\D/g, '') === normalizedDigits
      );
      const dupEmail = email
        ? ws.customers.find((c) => c.id !== id && c.email.toLowerCase() === email)
        : undefined;
      if (dupEmail) warnings.push(`Another customer (${dupEmail.name}) already uses ${email}.`);
      if (dupPhone) warnings.push(`Another customer (${dupPhone.name}) already uses ${updated.phone}.`);
    }

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      customers: curr.customers.map((c) => (c.id === id ? updated : c)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'customer.updated',
      entityType: 'customer',
      entityId: updated.id,
      details: `${updated.name}${updated.company ? ` (${updated.company})` : ''}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { customer: updated, warnings });
  });

  // Inventory Locations, Products, Transfers, Stock Adjustments, Valuation, Suppliers, PO/GRN, Stocktakes
  app.post('/api/locations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'locations', 'create')) {
      res.status(403).json({ error: 'Only workspace owners can create inventory locations.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const code = sanitizeText(req.body?.code, 20).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const name = sanitizeText(req.body?.name, 100);
    const address = sanitizeText(req.body?.address, 220) || undefined;
    const isDefault = Boolean(req.body?.isDefault);
    if (!code || !name) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Location code and name are required.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
      return;
    }
    if ((ws.locations || []).some((l) => l.code.toUpperCase() === code)) {
      sendWithIdempotency(req, res, idemKey, 409, { error: `Location code ${code} already exists.` });
      return;
    }

    const created: InventoryLocation = {
      id: `loc-${crypto.randomUUID()}`,
      code,
      name,
      address,
      isDefault,
    };
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      locations: isDefault
        ? [...(curr.locations || []).map((l) => ({ ...l, isDefault: false })), created]
        : [...(curr.locations || []), created],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'inventory.location_created',
      entityType: 'location',
      entityId: created.id,
      details: `${created.code} (${created.name})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { location: created });
  });

  app.post('/api/products', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'products', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const name = sanitizeText(req.body?.name, 140);
    const category = sanitizeText(req.body?.category, 80) || 'General';
    const price = parseBoundedNumber(req.body?.price, 0, 10_000_000);
    const cost = parseBoundedNumber(req.body?.cost, 0, 10_000_000);
    const quantity = parseBoundedNumber(req.body?.quantity, 0, 1_000_000);
    const lowStockLevel = parseBoundedNumber(req.body?.lowStockLevel, 0, 100_000);
    const isService = Boolean(req.body?.isService);
    const rawBarcode = sanitizeText(req.body?.barcode, 20);
    const photoUrl = validateUploadReference(req.body?.photoUrl, req.auth!.tenantId, 'product-photo');

    if (!name || price === null || cost === null || quantity === null || lowStockLevel === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Valid product details and numeric values are required.' });
      return;
    }
    if (rawBarcode && !isValidEAN13(rawBarcode)) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Barcode must be a valid 13-digit EAN-13 number (check digit failed), or leave blank.',
      });
      return;
    }

    let createdProduct!: Product;
    try {
      const outcome = runTenantTransaction(req.auth!.tenantId, (curr) => {
        let maxNum = 0;
        const usedSkus = new Set<string>();
        for (const p of curr.products) {
          usedSkus.add(p.sku.toUpperCase());
          const m = /^SKU-(\d+)$/i.exec(p.sku);
          if (m?.[1]) maxNum = Math.max(maxNum, Number(m[1]));
        }
        const customSku = sanitizeText(req.body?.sku, 40);
        if (customSku && usedSkus.has(customSku.toUpperCase())) {
          throw new HttpRouteError(409, `SKU "${customSku}" already exists in your product catalog.`);
        }
        let nextNum = Math.max(curr.products.length + 1, maxNum + 1);
        let autoSku = `SKU-${String(nextNum).padStart(4, '0')}`;
        while (usedSkus.has(autoSku.toUpperCase())) {
          nextNum += 1;
          autoSku = `SKU-${String(nextNum).padStart(4, '0')}`;
        }
        const sku = customSku || autoSku;
        const primaryLocId = sanitizeText(req.body?.locationId, 80) || getPrimaryLocationId(curr);
        const qtyRounded = isService ? 99 : Math.round(quantity * 1000) / 1000;
        const costRounded = roundMoney(cost);
        const today = getTodayISO();

        createdProduct = {
          id: `prd-${crypto.randomUUID()}`,
          sku,
          barcode: rawBarcode,
          name,
          category,
          price: roundMoney(price),
          cost: costRounded,
          quantity: qtyRounded,
          lowStockLevel: isService ? 0 : Math.round(lowStockLevel),
          isService,
          photoUrl,
          version: 1,
          locationStock: isService ? undefined : { [primaryLocId]: qtyRounded },
          fifoLots:
            !isService && qtyRounded > 0
              ? [
                  {
                    id: `lot-${crypto.randomUUID()}`,
                    date: today,
                    reference: 'OPENING',
                    quantityRemaining: qtyRounded,
                    unitCost: costRounded,
                    locationId: primaryLocId,
                  },
                ]
              : undefined,
        };

        const initialMovement: StockMovement | null =
          !isService && createdProduct.quantity > 0
            ? {
                id: `mov-${crypto.randomUUID()}`,
                productId: createdProduct.id,
                productName: createdProduct.name,
                type: 'in',
                quantityChange: createdProduct.quantity,
                reason: 'Initial opening stock',
                date: today,
                recordedBy: req.auth!.name,
                locationId: primaryLocId,
                unitCost: costRounded,
                referenceType: 'opening',
                referenceId: createdProduct.id,
              }
            : null;

        curr.products = [createdProduct, ...curr.products];
        if (initialMovement) {
          curr.stockMovements = [initialMovement, ...curr.stockMovements];
        }
        return createdProduct;
      });
      if (!outcome) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'product.created',
      entityType: 'product',
      entityId: createdProduct.id,
      details: `${createdProduct.sku}: ${createdProduct.name} (qty=${createdProduct.quantity})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { product: createdProduct });
  });

  app.put('/api/products/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'products', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const productId = sanitizeText(req.params.id, 80);
    const expectedVersion =
      req.body?.expectedVersion !== undefined ? parseBoundedNumber(req.body.expectedVersion, 1, 10_000_000) : undefined;

    try {
      const updated = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const idx = draft.products.findIndex((p) => p.id === productId);
        if (idx === -1) throw new HttpRouteError(404, 'Product not found.');
        const existing = draft.products[idx]!;
        const currentVersion = existing.version || 1;
        if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== currentVersion) {
          throw new HttpRouteError(409, 'Concurrent product modification detected. Refresh and try again.', {
            currentVersion,
          });
        }

        const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : existing.name;
        const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 80) : existing.category;
        const sku = req.body?.sku !== undefined ? sanitizeText(req.body.sku, 40) : existing.sku;
        const barcode = req.body?.barcode !== undefined ? sanitizeText(req.body.barcode, 20) : existing.barcode;
        const price =
          req.body?.price !== undefined ? parseBoundedNumber(req.body.price, 0, 10_000_000) : existing.price;
        const cost = req.body?.cost !== undefined ? parseBoundedNumber(req.body.cost, 0, 10_000_000) : existing.cost;
        const lowStockLevel =
          req.body?.lowStockLevel !== undefined
            ? parseBoundedNumber(req.body.lowStockLevel, 0, 100_000)
            : existing.lowStockLevel;
        const photoUrl =
          req.body?.photoUrl !== undefined
            ? req.body.photoUrl === ''
              ? undefined
              : validateUploadReference(req.body.photoUrl, req.auth!.tenantId, 'product-photo') ?? existing.photoUrl
            : existing.photoUrl;

        if (!name || !sku || price === null || cost === null || lowStockLevel === null) {
          throw new HttpRouteError(400, 'Valid product name, SKU, price, cost, and low stock threshold are required.');
        }
        if (draft.products.some((p) => p.id !== productId && p.sku.toUpperCase() === sku.toUpperCase())) {
          throw new HttpRouteError(409, `Another product already uses SKU "${sku}".`);
        }
        if (barcode && !isValidEAN13(barcode)) {
          throw new HttpRouteError(400, 'Barcode must be a valid 13-digit EAN-13 number or left blank.');
        }

        const nextProd: Product = {
          ...existing,
          name,
          category: category || existing.category,
          sku,
          barcode,
          price: roundMoney(price),
          cost: roundMoney(cost),
          lowStockLevel: existing.isService ? 0 : Math.round(lowStockLevel),
          photoUrl,
          version: currentVersion + 1,
        };
        draft.products[idx] = nextProd;
        return nextProd;
      });
      if (!updated) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'product.updated',
        entityType: 'product',
        entityId: updated.id,
        details: `${updated.sku}: ${updated.name} (v${updated.version})`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, { product: updated });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/products/:id/adjust', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'stock_adjust', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const productId = sanitizeText(req.params.id, 80);
    const rawDelta = parseBoundedNumber(req.body?.delta, -100_000, 100_000);
    const type = req.body?.type;
    const reason = sanitizeText(req.body?.reason, 180) || 'Manual stock adjustment';
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');
    const locationIdInput = sanitizeText(req.body?.locationId, 80) || undefined;
    const approveImmediately = req.body?.approveImmediately === true && req.auth!.role === 'owner';
    const expectedVersion =
      req.body?.expectedVersion !== undefined ? parseBoundedNumber(req.body.expectedVersion, 1, 10_000_000) : undefined;

    if (rawDelta === null || rawDelta === 0 || !isOneOf(type, ['in', 'out', 'adjustment'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid stock adjustment payload.' });
      return;
    }

    const signedDelta = type === 'out' ? -Math.abs(rawDelta) : type === 'in' ? Math.abs(rawDelta) : rawDelta;

    try {
      const outcome = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const prodIdx = draft.products.findIndex((p) => p.id === productId);
        if (prodIdx === -1) throw new HttpRouteError(404, 'Product not found.');
        const product = draft.products[prodIdx]!;
        if (product.isService) {
          throw new HttpRouteError(400, 'Service items do not track physical stock.');
        }

        const currentVersion = product.version || 1;
        if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== currentVersion) {
          throw new HttpRouteError(409, 'Concurrent stock modification detected. Refresh and try again.', {
            currentVersion,
          });
        }

        const locId = locationIdInput || getPrimaryLocationId(draft);
        const locExists = (draft.locations || []).some((l) => l.id === locId);
        if (!locExists) {
          throw new HttpRouteError(400, 'Selected inventory location does not exist.');
        }

        const nextQty = Math.round((product.quantity + signedDelta) * 1000) / 1000;
        if (nextQty < 0 && !allowBackorder) {
          throw new HttpRouteError(
            409,
            `Insufficient stock for "${product.name}". Available: ${product.quantity}, attempted change: ${signedDelta}.`
          );
        }

        const estimatedValue = roundMoney(Math.abs(signedDelta) * (product.cost || 0));
        const threshold = draft.settings.materialAdjustmentThreshold ?? 5000;
        if (estimatedValue > threshold && !approveImmediately) {
          const adjRequest: StockAdjustmentRequest = {
            id: `adj-${crypto.randomUUID()}`,
            productId: product.id,
            productName: product.name,
            locationId: locId,
            type,
            delta: signedDelta,
            reason,
            status: 'Pending Approval',
            estimatedValue,
            requestedBy: req.auth!.name,
            requestedAt: getTodayISO(),
          };
          draft.stockAdjustments = [adjRequest, ...(draft.stockAdjustments || [])];
          return { pendingApproval: true as const, adjRequest, product };
        }

        const nextLocStock = { ...(product.locationStock || { [getPrimaryLocationId(draft)]: product.quantity }) };
        const locCurrent = nextLocStock[locId] ?? 0;
        const locNext = Math.round((locCurrent + signedDelta) * 1000) / 1000;
        if (locNext < 0 && !allowBackorder && Object.keys(nextLocStock).length > 1) {
          throw new HttpRouteError(
            409,
            `Insufficient stock for "${product.name}" at selected location (available: ${locCurrent}).`
          );
        }
        nextLocStock[locId] = Math.max(0, locNext);

        const today = getTodayISO();
        let nextLots = [...(product.fifoLots || [])];
        if (signedDelta > 0) {
          nextLots.push({
            id: `lot-${crypto.randomUUID()}`,
            date: today,
            reference: 'ADJUST-IN',
            quantityRemaining: signedDelta,
            unitCost: product.cost,
            locationId: locId,
          });
        } else {
          nextLots = consumeStockForValuation(
            product,
            Math.abs(signedDelta),
            draft.settings.valuationMethod || 'weighted_average'
          ).nextLots;
        }

        const updatedProduct: Product = {
          ...product,
          quantity: nextQty,
          locationStock: nextLocStock,
          fifoLots: nextLots,
          version: currentVersion + 1,
        };
        draft.products[prodIdx] = updatedProduct;

        const movement: StockMovement = {
          id: `mov-${crypto.randomUUID()}`,
          productId: product.id,
          productName: product.name,
          type,
          quantityChange: signedDelta,
          reason,
          date: today,
          recordedBy: req.auth!.name,
          locationId: locId,
          unitCost: product.cost,
        };
        draft.stockMovements = [movement, ...draft.stockMovements];
        return { pendingApproval: false as const, product: updatedProduct, movement };
      });

      if (!outcome) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      if (outcome.pendingApproval) {
        appendAuditLog(req.auth!.tenantId, {
          actorUserId: req.auth!.userId,
          actorEmail: req.auth!.email,
          actorName: req.auth!.name,
          action: 'stock.adjustment_requested',
          entityType: 'stock_adjustment',
          entityId: outcome.adjRequest.id,
          details: `${outcome.product.name}: ${signedDelta} (R ${outcome.adjRequest.estimatedValue.toFixed(2)} — awaiting owner approval)`,
          ip: getClientIp(req),
        });
        sendWithIdempotency(req, res, idemKey, 202, {
          ok: true,
          pendingApproval: true,
          adjustmentRequest: outcome.adjRequest,
        });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'stock.adjusted',
        entityType: 'product',
        entityId: outcome.product.id,
        details: `${outcome.product.name}: ${signedDelta >= 0 ? '+' : ''}${signedDelta} (${reason})`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, {
        ok: true,
        pendingApproval: false,
        product: outcome.product,
        movement: outcome.movement,
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/stock-adjustments/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'stock_approvals', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can approve or decline material stock adjustments.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const decision = req.body?.decision;
    const note = sanitizeText(req.body?.note, 180) || undefined;
    if (!isOneOf(decision, ['Approved', 'Declined'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Decision must be Approved or Declined.' });
      return;
    }

    try {
      const result = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const list = draft.stockAdjustments || [];
        const reqIdx = list.findIndex((a) => a.id === id);
        if (reqIdx === -1) throw new HttpRouteError(404, 'Stock adjustment request not found.');
        const target = list[reqIdx]!;
        if (target.status !== 'Pending Approval') {
          throw new HttpRouteError(409, `Adjustment request has already been ${target.status}.`);
        }

        const today = getTodayISO();
        let updatedProduct: Product | undefined;
        let movement: StockMovement | undefined;

        if (decision === 'Approved') {
          const prodIdx = draft.products.findIndex((p) => p.id === target.productId);
          if (prodIdx === -1) throw new HttpRouteError(404, 'Referenced product no longer exists.');
          const prod = draft.products[prodIdx]!;
          const nextQty = Math.round((prod.quantity + target.delta) * 1000) / 1000;
          if (nextQty < 0 && !draft.settings.allowBackorder) {
            throw new HttpRouteError(409, `Cannot approve: resulting stock for ${prod.name} would drop below 0.`);
          }
          const locId = target.locationId || getPrimaryLocationId(draft);
          const nextLocStock = { ...(prod.locationStock || { [locId]: prod.quantity }) };
          nextLocStock[locId] = Math.max(0, Math.round(((nextLocStock[locId] ?? 0) + target.delta) * 1000) / 1000);

          let nextLots = [...(prod.fifoLots || [])];
          if (target.delta > 0) {
            nextLots.push({
              id: `lot-${crypto.randomUUID()}`,
              date: today,
              reference: 'APPROVED-ADJ',
              quantityRemaining: target.delta,
              unitCost: prod.cost,
              locationId: locId,
            });
          } else {
            nextLots = consumeStockForValuation(
              prod,
              Math.abs(target.delta),
              draft.settings.valuationMethod || 'weighted_average'
            ).nextLots;
          }

          updatedProduct = {
            ...prod,
            quantity: nextQty,
            locationStock: nextLocStock,
            fifoLots: nextLots,
            version: (prod.version || 1) + 1,
          };
          draft.products[prodIdx] = updatedProduct;

          movement = {
            id: `mov-${crypto.randomUUID()}`,
            productId: prod.id,
            productName: prod.name,
            type: target.type,
            quantityChange: target.delta,
            reason: `Approved Adj: ${target.reason}`,
            date: today,
            recordedBy: req.auth!.name,
            locationId: locId,
            unitCost: prod.cost,
            referenceType: 'stock_adjustment',
            referenceId: target.id,
          };
          draft.stockMovements = [movement, ...draft.stockMovements];
        }

        const updatedRequest: StockAdjustmentRequest = {
          ...target,
          status: decision,
          decidedBy: req.auth!.name,
          decidedAt: today,
          decisionNote: note,
        };
        list[reqIdx] = updatedRequest;
        draft.stockAdjustments = list;

        return { updatedRequest, updatedProduct, movement };
      });

      if (!result) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: decision === 'Approved' ? 'stock.adjustment_approved' : 'stock.adjustment_declined',
        entityType: 'stock_adjustment',
        entityId: id,
        details: `${result.updatedRequest.productName}: ${result.updatedRequest.delta}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, {
        ok: true,
        adjustmentRequest: result.updatedRequest,
        product: result.updatedProduct,
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/products/:id/transfer', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'stock_adjust', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const productId = sanitizeText(req.params.id, 80);
    const fromLocationId = sanitizeText(req.body?.fromLocationId, 80);
    const toLocationId = sanitizeText(req.body?.toLocationId, 80);
    const qty = parseBoundedNumber(req.body?.quantity, 0.001, 100_000);
    const reason = sanitizeText(req.body?.reason, 180) || 'Inter-location stock transfer';

    if (!fromLocationId || !toLocationId || fromLocationId === toLocationId || qty === null) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Valid distinct source/destination locations and positive transfer quantity are required.',
      });
      return;
    }

    try {
      const outcome = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const locs = draft.locations || [];
        const fromLoc = locs.find((l) => l.id === fromLocationId);
        const toLoc = locs.find((l) => l.id === toLocationId);
        if (!fromLoc || !toLoc) {
          throw new HttpRouteError(400, 'Source or destination location not found.');
        }

        const idx = draft.products.findIndex((p) => p.id === productId);
        if (idx === -1) throw new HttpRouteError(404, 'Product not found.');
        const prod = draft.products[idx]!;
        if (prod.isService) {
          throw new HttpRouteError(400, 'Service items cannot be transferred across locations.');
        }

        const locMap = { ...(prod.locationStock || { [getPrimaryLocationId(draft)]: prod.quantity }) };
        const avail = locMap[fromLocationId] ?? 0;
        if (avail < qty) {
          throw new HttpRouteError(409, `Insufficient stock in ${fromLoc.name} (available: ${avail}, requested: ${qty}).`);
        }
        locMap[fromLocationId] = Math.round((avail - qty) * 1000) / 1000;
        locMap[toLocationId] = Math.round(((locMap[toLocationId] ?? 0) + qty) * 1000) / 1000;

        const updatedProduct: Product = {
          ...prod,
          locationStock: locMap,
          version: (prod.version || 1) + 1,
        };
        draft.products[idx] = updatedProduct;

        const movement: StockMovement = {
          id: `mov-${crypto.randomUUID()}`,
          productId: prod.id,
          productName: prod.name,
          type: 'transfer',
          quantityChange: 0,
          reason: `Transfer ${qty} (${fromLoc.code} -> ${toLoc.code}): ${reason}`,
          date: getTodayISO(),
          recordedBy: req.auth!.name,
          locationId: toLocationId,
          unitCost: prod.cost,
        };
        draft.stockMovements = [movement, ...draft.stockMovements];
        return { updatedProduct, movement, fromLoc, toLoc };
      });

      if (!outcome) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'stock.transferred',
        entityType: 'product',
        entityId: outcome.updatedProduct.id,
        details: `${outcome.updatedProduct.name}: ${qty} from ${outcome.fromLoc.code} to ${outcome.toLoc.code}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, {
        ok: true,
        product: outcome.updatedProduct,
        movement: outcome.movement,
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.get('/api/inventory/valuation', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'products', 'read')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    const method: StockValuationMethod = ws.settings.valuationMethod || 'weighted_average';
    const items = ws.products
      .filter((p) => !p.isService)
      .map((p) => {
        const valCents = computeProductValuationCents(p, method);
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          quantity: p.quantity,
          weightedAvgCost: p.cost,
          valuationAmount: centsToRands(valCents),
          valuationCents: valCents,
          fifoLotCount: p.fifoLots?.length || 0,
        };
      });
    const totalValuationCents = sumCents(items.map((i) => i.valuationAmount));
    res.json({
      method,
      totalValuation: centsToRands(totalValuationCents),
      totalValuationCents,
      items,
    });
  });

  // Suppliers, Purchase Orders, Goods Received Notes (GRN), & Stocktakes
  app.get('/api/suppliers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'suppliers', 'read')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    res.json({ suppliers: ws?.suppliers || [] });
  });

  app.post('/api/suppliers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'suppliers', 'create')) {
      res.status(403).json({ error: 'Only workspace owners can create suppliers.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const name = sanitizeText(req.body?.name, 140);
    const contactName = sanitizeText(req.body?.contactName, 100) || undefined;
    const email = sanitizeText(req.body?.email, 160).toLowerCase() || undefined;
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const address = sanitizeText(req.body?.address, 260) || undefined;
    const vatNumber = sanitizeText(req.body?.vatNumber, 20).replace(/\s+/g, '') || undefined;
    const paymentTermsDays =
      req.body?.paymentTermsDays !== undefined ? parseBoundedNumber(req.body.paymentTermsDays, 0, 180) : 30;
    const notes = sanitizeMultilineText(req.body?.notes, 500) || undefined;

    if (!name || paymentTermsDays === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Supplier name is required.' });
      return;
    }
    if (email && !isValidEmail(email)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid supplier email address.' });
      return;
    }
    if (rawPhone && !isValidSAPhone(rawPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid South African phone number.' });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA VAT number must be 10 digits starting with 4.' });
      return;
    }

    const created: Supplier = {
      id: `sup-${crypto.randomUUID()}`,
      name,
      contactName,
      email,
      phone: rawPhone ? formatSAPhone(rawPhone) : undefined,
      address,
      vatNumber,
      paymentTermsDays: Math.round(paymentTermsDays),
      notes,
      active: true,
      createdAt: getTodayISO(),
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      suppliers: [created, ...(curr.suppliers || [])],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'supplier.created',
      entityType: 'supplier',
      entityId: created.id,
      details: created.name,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { supplier: created });
  });

  app.put('/api/suppliers/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'suppliers', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can update suppliers.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = (ws?.suppliers || []).find((s) => s.id === id);
    if (!existing) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Supplier not found.' });
      return;
    }

    const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : existing.name;
    const vatNumber =
      req.body?.vatNumber !== undefined
        ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, '') || undefined
        : existing.vatNumber;
    if (!name) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Supplier name is required.' });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA VAT number must be 10 digits starting with 4.' });
      return;
    }

    const updated: Supplier = {
      ...existing,
      name,
      contactName:
        req.body?.contactName !== undefined ? sanitizeText(req.body.contactName, 100) || undefined : existing.contactName,
      email:
        req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() || undefined : existing.email,
      phone: req.body?.phone !== undefined ? sanitizeText(req.body.phone, 32) || undefined : existing.phone,
      address: req.body?.address !== undefined ? sanitizeText(req.body.address, 260) || undefined : existing.address,
      vatNumber,
      active: typeof req.body?.active === 'boolean' ? req.body.active : existing.active,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      suppliers: (curr.suppliers || []).map((s) => (s.id === id ? updated : s)),
    }));
    sendWithIdempotency(req, res, idemKey, 200, { supplier: updated });
  });

  app.post('/api/purchase-orders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'purchase_orders', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const supplierId = sanitizeText(req.body?.supplierId, 80);
    const locationId = sanitizeText(req.body?.locationId, 80) || undefined;
    const expectedDate = isValidISODate(req.body?.expectedDate) ? req.body.expectedDate : undefined;
    const notes = sanitizeMultilineText(req.body?.notes, 500) || undefined;
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

    if (!supplierId || rawItems.length === 0) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Supplier and at least one purchase order item are required.' });
      return;
    }

    try {
      const createdPo = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const supplier = (draft.suppliers || []).find((s) => s.id === supplierId);
        if (!supplier) throw new HttpRouteError(404, 'Supplier not found.');

        const items = rawItems.map((raw: Record<string, unknown>) => {
          const prodId = sanitizeText(raw.productId, 80);
          const prod = draft.products.find((p) => p.id === prodId);
          if (!prod || prod.isService) {
            throw new HttpRouteError(400, 'Purchase orders require valid physical catalog products.');
          }
          const qty = parseBoundedNumber(raw.quantityOrdered, 0.001, 100_000);
          const cost =
            raw.unitCost !== undefined ? parseBoundedNumber(raw.unitCost, 0, 10_000_000) : prod.cost;
          if (qty === null || cost === null) {
            throw new HttpRouteError(400, 'Valid positive quantity and unit cost are required on PO lines.');
          }
          return {
            id: `poi-${crypto.randomUUID()}`,
            productId: prod.id,
            productName: prod.name,
            sku: prod.sku,
            quantityOrdered: Math.round(qty * 1000) / 1000,
            quantityReceived: 0,
            unitCost: roundMoney(cost),
          };
        });

        const seq = allocateUniqueSeqNumber(
          (draft.purchaseOrders || []).map((p) => p.poNumber),
          'PO',
          'PO',
          draft.settings.nextPoNumber || (draft.purchaseOrders || []).length + 1
        );

        const po: PurchaseOrder = {
          id: `po-${crypto.randomUUID()}`,
          poNumber: seq.number,
          supplierId: supplier.id,
          supplierName: supplier.name,
          locationId: locationId || getPrimaryLocationId(draft),
          orderDate: getTodayISO(),
          expectedDate,
          status: 'Ordered',
          items,
          notes,
          createdBy: req.auth!.name,
        };
        draft.purchaseOrders = [po, ...(draft.purchaseOrders || [])];
        draft.settings.nextPoNumber = seq.nextCounter;
        return po;
      });

      if (!createdPo) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'inventory.po_created',
        entityType: 'purchase_order',
        entityId: createdPo.id,
        details: `${createdPo.poNumber} (${createdPo.supplierName})`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 201, { purchaseOrder: createdPo });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/purchase-orders/:id/receive', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'grns', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const poId = sanitizeText(req.params.id, 80);
    const notes = sanitizeText(req.body?.notes, 220) || undefined;
    const rawLines = Array.isArray(req.body?.items) ? req.body.items : [];

    try {
      const outcome = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const poList = draft.purchaseOrders || [];
        const poIdx = poList.findIndex((p) => p.id === poId);
        if (poIdx === -1) throw new HttpRouteError(404, 'Purchase order not found.');
        const po = poList[poIdx]!;
        if (po.status === 'Received' || po.status === 'Cancelled') {
          throw new HttpRouteError(409, `Purchase order ${po.poNumber} is already ${po.status}.`);
        }

        const locId = sanitizeText(req.body?.locationId, 80) || po.locationId || getPrimaryLocationId(draft);
        const today = getTodayISO();

        // If items omitted, receive all remaining quantities
        const receiveSpecs: Array<{ poItemId: string; quantityReceived: number; unitCost?: number }> =
          rawLines.length > 0
            ? rawLines.map((l: Record<string, unknown>) => ({
                poItemId: sanitizeText(l.poItemId, 80),
                quantityReceived: parseBoundedNumber(l.quantityReceived, 0.001, 100_000) ?? 0,
                unitCost: l.unitCost !== undefined ? parseBoundedNumber(l.unitCost, 0, 10_000_000) ?? undefined : undefined,
              }))
            : po.items
                .filter((i) => i.quantityOrdered - i.quantityReceived > 0)
                .map((i) => ({ poItemId: i.id, quantityReceived: i.quantityOrdered - i.quantityReceived }));

        if (receiveSpecs.length === 0) {
          throw new HttpRouteError(400, 'No remaining quantities to receive on this purchase order.');
        }

        const seq = allocateUniqueSeqNumber(
          (draft.goodsReceivedNotes || []).map((g) => g.grnNumber),
          'GRN',
          'GRN',
          draft.settings.nextGrnNumber || (draft.goodsReceivedNotes || []).length + 1
        );

        const grnItems: GoodsReceivedNote['items'] = [];
        for (const spec of receiveSpecs) {
          const poLine = po.items.find((i) => i.id === spec.poItemId);
          if (!poLine) throw new HttpRouteError(400, `PO line ${spec.poItemId} not found.`);
          const remaining = Math.round((poLine.quantityOrdered - poLine.quantityReceived) * 1000) / 1000;
          if (spec.quantityReceived <= 0 || spec.quantityReceived > remaining + 1e-6) {
            throw new HttpRouteError(
              409,
              `Cannot receive ${spec.quantityReceived} of ${poLine.productName} (only ${remaining} outstanding on ${po.poNumber}).`
            );
          }

          const prodIdx = draft.products.findIndex((p) => p.id === poLine.productId);
          if (prodIdx === -1) throw new HttpRouteError(404, `Product ${poLine.productId} not found.`);
          const prod = draft.products[prodIdx]!;
          const unitCost = roundMoney(spec.unitCost ?? poLine.unitCost);

          const oldQty = Math.max(0, prod.quantity);
          const oldTotalCostCents = Math.round(oldQty * roundHalfUpCents(prod.cost));
          const recCostCents = Math.round(spec.quantityReceived * roundHalfUpCents(unitCost));
          const nextQty = Math.round((prod.quantity + spec.quantityReceived) * 1000) / 1000;
          const nextWeightedCost =
            nextQty > 0 ? centsToRands(Math.round((oldTotalCostCents + recCostCents) / nextQty)) : unitCost;

          const nextLocStock = { ...(prod.locationStock || { [getPrimaryLocationId(draft)]: prod.quantity }) };
          nextLocStock[locId] = Math.round(((nextLocStock[locId] ?? 0) + spec.quantityReceived) * 1000) / 1000;

          const newLot: FifoLot = {
            id: `lot-${crypto.randomUUID()}`,
            date: today,
            reference: `${seq.number} (${po.poNumber})`,
            quantityRemaining: spec.quantityReceived,
            unitCost,
            locationId: locId,
          };

          draft.products[prodIdx] = {
            ...prod,
            quantity: nextQty,
            cost: nextWeightedCost,
            locationStock: nextLocStock,
            fifoLots: [...(prod.fifoLots || []), newLot],
            version: (prod.version || 1) + 1,
          };

          poLine.quantityReceived = Math.round((poLine.quantityReceived + spec.quantityReceived) * 1000) / 1000;

          grnItems.push({
            poItemId: poLine.id,
            productId: prod.id,
            productName: prod.name,
            quantityReceived: spec.quantityReceived,
            unitCost,
          });

          draft.stockMovements = [
            {
              id: `mov-${crypto.randomUUID()}`,
              productId: prod.id,
              productName: prod.name,
              type: 'in',
              quantityChange: spec.quantityReceived,
              reason: `GRN ${seq.number} (${po.poNumber} · ${po.supplierName})`,
              date: today,
              recordedBy: req.auth!.name,
              locationId: locId,
              unitCost,
              referenceType: 'grn',
              referenceId: seq.number,
            },
            ...draft.stockMovements,
          ];
        }

        const allReceived = po.items.every((i) => i.quantityReceived >= i.quantityOrdered - 1e-6);
        po.status = allReceived ? 'Received' : 'Partially Received';
        poList[poIdx] = po;
        draft.purchaseOrders = poList;

        const grn: GoodsReceivedNote = {
          id: `grn-${crypto.randomUUID()}`,
          grnNumber: seq.number,
          purchaseOrderId: po.id,
          poNumber: po.poNumber,
          supplierId: po.supplierId,
          supplierName: po.supplierName,
          locationId: locId,
          receivedDate: today,
          items: grnItems,
          notes,
          receivedBy: req.auth!.name,
        };
        draft.goodsReceivedNotes = [grn, ...(draft.goodsReceivedNotes || [])];
        draft.settings.nextGrnNumber = seq.nextCounter;
        return { po, grn };
      });

      if (!outcome) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'inventory.grn_received',
        entityType: 'grn',
        entityId: outcome.grn.id,
        details: `${outcome.grn.grnNumber} against ${outcome.po.poNumber}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 201, {
        ok: true,
        purchaseOrder: outcome.po,
        grn: outcome.grn,
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/stocktakes', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'stocktakes', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const rawCounts = Array.isArray(req.body?.items) ? req.body.items : [];
    const applyVariances = req.body?.applyVariances !== false;
    const notes = sanitizeMultilineText(req.body?.notes, 500) || undefined;
    const locationIdInput = sanitizeText(req.body?.locationId, 80) || undefined;

    if (rawCounts.length === 0) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'At least one counted product line is required.' });
      return;
    }

    try {
      const stocktake = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const locId = locationIdInput || getPrimaryLocationId(draft);
        const today = getTodayISO();
        const seq = allocateUniqueSeqNumber(
          (draft.stocktakes || []).map((s) => s.number),
          'ST',
          'ST',
          draft.settings.nextStocktakeNumber || (draft.stocktakes || []).length + 1
        );

        const stItems: Stocktake['items'] = [];
        let totalVarianceUnits = 0;
        let totalVarianceCents = 0;

        for (const raw of rawCounts) {
          const item = raw as Record<string, unknown>;
          const productId = sanitizeText(item.productId, 80);
          const countedQty = parseBoundedNumber(item.countedQty, 0, 1_000_000);
          const prodIdx = draft.products.findIndex((p) => p.id === productId);
          if (prodIdx === -1 || countedQty === null) {
            throw new HttpRouteError(400, 'Each stocktake item must reference a valid product and non-negative count.');
          }
          const prod = draft.products[prodIdx]!;
          if (prod.isService) continue;

          const expectedQty = prod.locationStock && locationIdInput
            ? prod.locationStock[locId] ?? 0
            : prod.quantity;
          const varianceQty = Math.round((countedQty - expectedQty) * 1000) / 1000;
          const varianceCents = Math.round(varianceQty * roundHalfUpCents(prod.cost));

          totalVarianceUnits = Math.round((totalVarianceUnits + varianceQty) * 1000) / 1000;
          totalVarianceCents += varianceCents;

          stItems.push({
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            expectedQty,
            countedQty,
            varianceQty,
            unitCost: prod.cost,
            varianceValue: centsToRands(varianceCents),
          });

          if (applyVariances && varianceQty !== 0) {
            const nextLocStock = { ...(prod.locationStock || { [getPrimaryLocationId(draft)]: prod.quantity }) };
            if (locationIdInput) {
              nextLocStock[locId] = countedQty;
            } else {
              nextLocStock[locId] = Math.max(0, Math.round(((nextLocStock[locId] ?? prod.quantity) + varianceQty) * 1000) / 1000);
            }
            const nextTotalQty = locationIdInput
              ? Object.values(nextLocStock).reduce((s, q) => Math.round((s + q) * 1000) / 1000, 0)
              : countedQty;

            draft.products[prodIdx] = {
              ...prod,
              quantity: nextTotalQty,
              locationStock: nextLocStock,
              version: (prod.version || 1) + 1,
            };

            draft.stockMovements = [
              {
                id: `mov-${crypto.randomUUID()}`,
                productId: prod.id,
                productName: prod.name,
                type: 'adjustment',
                quantityChange: varianceQty,
                reason: `Stocktake ${seq.number} variance`,
                date: today,
                recordedBy: req.auth!.name,
                locationId: locId,
                unitCost: prod.cost,
                referenceType: 'stocktake',
                referenceId: seq.number,
              },
              ...draft.stockMovements,
            ];
          }
        }

        const record: Stocktake = {
          id: `st-${crypto.randomUUID()}`,
          number: seq.number,
          date: today,
          locationId: locId,
          status: applyVariances ? 'Completed' : 'Draft',
          items: stItems,
          totalVarianceUnits,
          totalVarianceValue: centsToRands(totalVarianceCents),
          notes,
          recordedBy: req.auth!.name,
          completedBy: applyVariances ? req.auth!.name : undefined,
          completedAt: applyVariances ? today : undefined,
        };
        draft.stocktakes = [record, ...(draft.stocktakes || [])];
        draft.settings.nextStocktakeNumber = seq.nextCounter;
        return record;
      });

      if (!stocktake) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'inventory.stocktake_recorded',
        entityType: 'stocktake',
        entityId: stocktake.id,
        details: `${stocktake.number}: ${stocktake.items.length} item(s), variance ${stocktake.totalVarianceUnits}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 201, { stocktake });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  // Helper to validate & resolve lines + permissions + VAT treatment + stock check
  function resolveDocumentLines(
    ws: NonNullable<ReturnType<typeof getTenantWorkspace>>,
    rawItems: unknown,
    role: UserRole,
    docDiscountPct: number,
    defaultVatTreatment?: VatTreatment
  ):
    | {
        ok: true;
        items: LineItem[];
        priceOverrides: string[];
      }
    | { ok: false; status: number; error: string } {
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 100) {
      return { ok: false, status: 400, error: 'Document must contain between 1 and 100 line items.' };
    }
    const policy = getPriceOverridePolicy(role);
    if (docDiscountPct > policy.maxDocumentDiscountPercent) {
      return {
        ok: false,
        status: 403,
        error: `Your role allows a maximum document discount of ${policy.maxDocumentDiscountPercent}%.`,
      };
    }

    const items: LineItem[] = [];
    const priceOverrides: string[] = [];

    for (const raw of rawItems) {
      const item = raw as Record<string, unknown>;
      const productId = typeof item.productId === 'string' && item.productId.trim() ? item.productId.trim() : undefined;
      const qty = parseBoundedNumber(item.quantity, 0.001, 100_000);
      const lineDiscount =
        item.discountPercent !== undefined ? parseBoundedNumber(item.discountPercent, 0, 100) : 0;
      const vatTreatment = isOneOf(item.vatTreatment, VAT_TREATMENTS)
        ? item.vatTreatment
        : defaultVatTreatment;

      if (qty === null || lineDiscount === null) {
        return { ok: false, status: 400, error: 'Each line item requires a positive quantity and valid discount.' };
      }
      if (lineDiscount > policy.maxLineDiscountPercent) {
        return {
          ok: false,
          status: 403,
          error: `Your role allows a maximum line discount of ${policy.maxLineDiscountPercent}%.`,
        };
      }

      if (productId) {
        const prod = ws.products.find((p) => p.id === productId);
        if (!prod) {
          return { ok: false, status: 400, error: `Referenced product (${productId}) does not exist.` };
        }
        const requestedPrice =
          item.unitPrice !== undefined ? parseBoundedNumber(item.unitPrice, 0, 10_000_000) : prod.price;
        if (requestedPrice === null) {
          return { ok: false, status: 400, error: 'Invalid unit price on line item.' };
        }
        const finalPrice = roundMoney(requestedPrice);
        if (finalPrice !== prod.price) {
          if (!policy.canOverrideUnitPrice) {
            return {
              ok: false,
              status: 403,
              error: `Your role cannot override catalog unit prices (${prod.name}). Use line discounts up to ${policy.maxLineDiscountPercent}%.`,
            };
          }
          priceOverrides.push(`${prod.name}: ${prod.price} -> ${finalPrice}`);
        }
        const desc = sanitizeText(item.description, 220) || prod.name;
        items.push({
          id: `li-${crypto.randomUUID()}`,
          productId: prod.id,
          description: desc,
          quantity: Math.round(qty * 1000) / 1000,
          unitPrice: finalPrice,
          costPrice: prod.cost,
          discountPercent: lineDiscount > 0 ? roundMoney(lineDiscount) : undefined,
          vatTreatment,
        });
      } else {
        const desc = sanitizeText(item.description, 220);
        const unitPrice = parseBoundedNumber(item.unitPrice, 0, 10_000_000);
        const rawCost = item.costPrice !== undefined ? parseBoundedNumber(item.costPrice, 0, 10_000_000) : 0;
        if (!desc || unitPrice === null || rawCost === null) {
          return { ok: false, status: 400, error: 'Custom line items require a description and unit price.' };
        }
        items.push({
          id: `li-${crypto.randomUUID()}`,
          description: desc,
          quantity: Math.round(qty * 1000) / 1000,
          unitPrice: roundMoney(unitPrice),
          costPrice: role === 'owner' ? roundMoney(rawCost) : 0,
          discountPercent: lineDiscount > 0 ? roundMoney(lineDiscount) : undefined,
          vatTreatment,
        });
      }
    }

    return { ok: true, items, priceOverrides };
  }

  function validateStockAndDeduct(
    ws: NonNullable<ReturnType<typeof getTenantWorkspace>>,
    items: LineItem[],
    docNumber: string,
    actorName: string,
    allowBackorder: boolean,
    locationId?: string
  ):
    | { ok: true; nextProducts: Product[]; movements: StockMovement[]; updatedItems: LineItem[] }
    | { ok: false; status: number; error: string } {
    const neededByProduct = new Map<string, number>();
    for (const li of items) {
      if (!li.productId) continue;
      neededByProduct.set(li.productId, (neededByProduct.get(li.productId) || 0) + li.quantity);
    }

    const locId = locationId || getPrimaryLocationId(ws);
    const shortItems: string[] = [];
    for (const [productId, neededQty] of neededByProduct.entries()) {
      const prod = ws.products.find((p) => p.id === productId);
      if (!prod || prod.isService) continue;
      const available = locationId && prod.locationStock ? (prod.locationStock[locId] ?? prod.quantity) : prod.quantity;
      if (available < neededQty) {
        shortItems.push(`${prod.name} (need ${neededQty}, available ${available})`);
      }
    }

    if (shortItems.length > 0 && !allowBackorder) {
      return {
        ok: false,
        status: 409,
        error: `Insufficient stock for: ${shortItems.join('; ')}. Enable Backorder override or adjust stock first.`,
      };
    }

    const today = getTodayISO();
    const movements: StockMovement[] = [];
    const valuationMethod = ws.settings.valuationMethod || 'weighted_average';
    const consumedCostByProduct = new Map<string, number>();

    const nextProducts = ws.products.map((prod) => {
      const needed = neededByProduct.get(prod.id);
      if (!needed || prod.isService) return prod;
      const newQty = Math.round((prod.quantity - needed) * 1000) / 1000;
      const { unitCost, nextLots } = consumeStockForValuation(prod, needed, valuationMethod);
      consumedCostByProduct.set(prod.id, unitCost);

      const nextLocStock = { ...(prod.locationStock || { [getPrimaryLocationId(ws)]: prod.quantity }) };
      nextLocStock[locId] = Math.max(0, Math.round(((nextLocStock[locId] ?? prod.quantity) - needed) * 1000) / 1000);

      movements.push({
        id: `mov-${crypto.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: 'out',
        quantityChange: -needed,
        reason: `Invoiced Sale (${docNumber})`,
        date: today,
        recordedBy: actorName,
        locationId: locId,
        unitCost,
        referenceType: 'invoice',
        referenceId: docNumber,
      });
      return {
        ...prod,
        quantity: newQty,
        locationStock: nextLocStock,
        fifoLots: nextLots,
        version: (prod.version || 1) + 1,
      };
    });

    const updatedItems = items.map((li) => {
      if (!li.productId || !consumedCostByProduct.has(li.productId)) return li;
      return { ...li, costPrice: consumedCostByProduct.get(li.productId)! };
    });

    return { ok: true, nextProducts, movements, updatedItems };
  }

  function validateSarsCompliance(
    ws: NonNullable<ReturnType<typeof getTenantWorkspace>>,
    params: {
      type: 'quote' | 'invoice';
      status: 'Draft' | 'Sent';
      vatEnabled: boolean;
      vatTreatment?: VatTreatment;
      items: LineItem[];
      discountPercent: number;
      customer: Customer;
    }
  ): { ok: true } | { ok: false; status: number; error: string } {
    const totals = calcDocumentTotals({
      items: params.items,
      vatEnabled: params.vatEnabled,
      vatTreatment: params.vatTreatment,
      discountPercent: params.discountPercent,
    });
    const chargesVatableSupply = totals.standardSubtotalCents > 0 || totals.zeroRatedSubtotalCents > 0;

    if ((params.vatEnabled || chargesVatableSupply) && !isSupplierTaxInvoiceEligible(ws.settings, true)) {
      return {
        ok: false,
        status: 400,
        error:
          'VAT cannot be charged until your business is marked VAT-registered with a valid 10-digit SA VAT number (starting with 4) in Settings.',
      };
    }

    if (params.type === 'invoice' && params.status === 'Sent') {
      if (!isWorkspaceOnboardingReady(ws.settings)) {
        return {
          ok: false,
          status: 400,
          error:
            'Complete your business onboarding (Company Name, Address, and EFT Banking Details in Settings) before sending invoices.',
        };
      }

      if (chargesVatableSupply && totals.totalCents > SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS) {
        if (!params.customer.address || !params.customer.address.trim()) {
          return {
            ok: false,
            status: 400,
            error:
              'SARS requires recipient physical address (and VAT number for VAT-registered customers) on Tax Invoices over R 5 000.',
          };
        }
        // Only require customer VAT number unless customer is explicitly flagged as non-VAT-registered
        if (params.customer.vatRegistered !== false) {
          if (!params.customer.vatNumber || !isValidSAVatNumber(params.customer.vatNumber)) {
            return {
              ok: false,
              status: 400,
              error:
                'SARS requires a valid 10-digit recipient VAT number on Full Tax Invoices over R 5 000 (or mark customer as Non-VAT vendor).',
            };
          }
        }
      }
    }

    return { ok: true };
  }

  // Documents (Quotes, Invoices, Credit Notes)
  app.post('/api/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const docType = req.body?.type;
    if (!isOneOf(docType, ['quote', 'invoice'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Document type must be quote or invoice.' });
      return;
    }
    const requestedStatus: 'Draft' | 'Sent' = req.body?.status === 'Draft' ? 'Draft' : 'Sent';
    const customerId = sanitizeText(req.body?.customerId, 80);
    const issueDate = req.body?.issueDate;
    const supplyDate = req.body?.supplyDate !== undefined && req.body.supplyDate !== '' ? req.body.supplyDate : issueDate;
    const dueDate = req.body?.dueDate;
    const discountPercent =
      req.body?.discountPercent !== undefined ? parseBoundedNumber(req.body.discountPercent, 0, 100) : 0;
    const vatTreatment: VatTreatment = isOneOf(req.body?.vatTreatment, VAT_TREATMENTS)
      ? req.body.vatTreatment
      : Boolean(req.body?.vatEnabled)
      ? 'standard'
      : 'non_vatable';
    const vatEnabled =
      vatTreatment === 'standard' || vatTreatment === 'zero_rated'
        ? true
        : req.body?.vatTreatment
        ? false
        : Boolean(req.body?.vatEnabled);
    const locationId = sanitizeText(req.body?.locationId, 80) || undefined;
    const deliveryStatus: DeliveryStatus = isOneOf(req.body?.deliveryStatus, DELIVERY_STATUSES)
      ? req.body.deliveryStatus
      : requestedStatus === 'Draft'
      ? 'Not Sent'
      : 'Sent';
    const notes = sanitizeMultilineText(req.body?.notes, 1000);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');

    if (!isValidISODate(issueDate) || !isValidISODate(supplyDate) || !isValidISODate(dueDate)) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Issue date, supply date, and due date must be valid calendar dates.',
      });
      return;
    }
    if (dueDate < issueDate) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Due / valid-until date cannot precede the issue date.' });
      return;
    }
    if (discountPercent === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid document discount percentage.' });
      return;
    }

    try {
      const txResult = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const customer = draft.customers.find((c) => c.id === customerId);
        if (!customer) throw new HttpRouteError(404, 'Selected customer does not exist.');

        const lineRes = resolveDocumentLines(draft, req.body?.items, req.auth!.role, discountPercent, vatTreatment);
        if (!lineRes.ok) throw new HttpRouteError(lineRes.status, lineRes.error);

        const sarsCheck = validateSarsCompliance(draft, {
          type: docType,
          status: requestedStatus,
          vatEnabled,
          vatTreatment,
          items: lineRes.items,
          discountPercent,
          customer,
        });
        if (!sarsCheck.ok) throw new HttpRouteError(sarsCheck.status, sarsCheck.error);

        const seq = allocateUniqueSeqNumber(
          draft.documents.filter((d) => d.type === docType).map((d) => d.number),
          docType === 'invoice' ? draft.settings.invoicePrefix : draft.settings.quotePrefix,
          docType === 'invoice' ? 'INV' : 'QUO',
          docType === 'invoice'
            ? draft.settings.nextInvoiceNumber || draft.documents.filter((d) => d.type === 'invoice').length + 1
            : draft.settings.nextQuoteNumber || draft.documents.filter((d) => d.type === 'quote').length + 1
        );

        let finalItems = lineRes.items;
        if (docType === 'invoice' && requestedStatus === 'Sent') {
          const stockRes = validateStockAndDeduct(
            draft,
            lineRes.items,
            seq.number,
            req.auth!.name,
            allowBackorder,
            locationId
          );
          if (!stockRes.ok) throw new HttpRouteError(stockRes.status, stockRes.error);
          draft.products = stockRes.nextProducts;
          draft.stockMovements = [...stockRes.movements, ...draft.stockMovements];
          finalItems = stockRes.updatedItems;
        }

        const newDoc: QuoteInvoice = {
          id: `doc-${crypto.randomUUID()}`,
          type: docType,
          number: seq.number,
          customerId: customer.id,
          customerName: customer.name,
          customerCompany: customer.company,
          customerPhone: customer.phone,
          customerAddress: customer.address,
          customerVatNumber: customer.vatNumber,
          customerVatRegistered: customer.vatRegistered,
          issueDate,
          supplyDate,
          dueDate,
          items: finalItems,
          vatEnabled,
          vatTreatment,
          discountPercent: roundMoney(discountPercent),
          status: requestedStatus,
          deliveryStatus: docType === 'invoice' ? deliveryStatus : undefined,
          locationId: locationId || getPrimaryLocationId(draft),
          payments: [],
          issuedAt: requestedStatus === 'Sent' ? new Date().toISOString() : undefined,
          notes: notes || undefined,
          version: 1,
        };

        draft.documents = [newDoc, ...draft.documents];
        if (docType === 'invoice') draft.settings.nextInvoiceNumber = seq.nextCounter;
        else draft.settings.nextQuoteNumber = seq.nextCounter;

        return { newDoc, priceOverrides: lineRes.priceOverrides, allDocs: draft.documents };
      });

      if (!txResult) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      const { newDoc, priceOverrides, allDocs } = txResult;
      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.created',
        entityType: 'document',
        entityId: newDoc.id,
        details: `${newDoc.number} (${newDoc.type}, ${newDoc.status})`,
        ip: getClientIp(req),
      });

      if (priceOverrides.length > 0) {
        appendAuditLog(req.auth!.tenantId, {
          actorUserId: req.auth!.userId,
          actorEmail: req.auth!.email,
          actorName: req.auth!.name,
          action: 'document.price_override',
          entityType: 'document',
          entityId: newDoc.id,
          details: `${newDoc.number}: ${priceOverrides.join('; ')}`,
          ip: getClientIp(req),
        });
      }

      const derived: QuoteInvoice = { ...newDoc, status: deriveDocumentStatus(newDoc, getTodayISO(), allDocs) };
      sendWithIdempotency(req, res, idemKey, 201, { document: derived });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.patch('/api/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const doc = ws?.documents.find((d) => d.id === id);
    if (!ws || !doc) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Document not found.' });
      return;
    }
    if (doc.status !== 'Draft') {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: 'Issued financial documents are immutable and cannot be edited directly. Issue a Credit Note or create a new Draft.',
      });
      return;
    }

    const customerId = req.body?.customerId ? sanitizeText(req.body.customerId, 80) : doc.customerId;
    const customer = ws.customers.find((c) => c.id === customerId);
    if (!customer) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Selected customer does not exist.' });
      return;
    }

    const issueDate = req.body?.issueDate ?? doc.issueDate;
    const supplyDate =
      req.body?.supplyDate !== undefined ? req.body.supplyDate : doc.supplyDate || issueDate;
    const dueDate = req.body?.dueDate ?? doc.dueDate;
    const discountPercent =
      req.body?.discountPercent !== undefined
        ? parseBoundedNumber(req.body.discountPercent, 0, 100)
        : doc.discountPercent;
    const vatTreatment: VatTreatment = isOneOf(req.body?.vatTreatment, VAT_TREATMENTS)
      ? req.body.vatTreatment
      : doc.vatTreatment || (Boolean(req.body?.vatEnabled ?? doc.vatEnabled) ? 'standard' : 'non_vatable');
    const vatEnabled =
      vatTreatment === 'standard' || vatTreatment === 'zero_rated'
        ? true
        : req.body?.vatTreatment !== undefined
        ? false
        : req.body?.vatEnabled !== undefined
        ? Boolean(req.body.vatEnabled)
        : doc.vatEnabled;
    const notes = req.body?.notes !== undefined ? sanitizeMultilineText(req.body.notes, 1000) : doc.notes || '';

    if (
      !isValidISODate(issueDate) ||
      !isValidISODate(supplyDate) ||
      !isValidISODate(dueDate) ||
      dueDate < issueDate ||
      discountPercent === null
    ) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Valid dates and discount percentage are required.' });
      return;
    }

    const lineRes = resolveDocumentLines(ws, req.body?.items ?? doc.items, req.auth!.role, discountPercent, vatTreatment);
    if (!lineRes.ok) {
      sendWithIdempotency(req, res, idemKey, lineRes.status, { error: lineRes.error });
      return;
    }

    const sarsCheck = validateSarsCompliance(ws, {
      type: doc.type === 'quote' ? 'quote' : 'invoice',
      status: 'Draft',
      vatEnabled,
      vatTreatment,
      items: lineRes.items,
      discountPercent,
      customer,
    });
    if (!sarsCheck.ok) {
      sendWithIdempotency(req, res, idemKey, sarsCheck.status, { error: sarsCheck.error });
      return;
    }

    const updatedDoc: QuoteInvoice = {
      ...doc,
      customerId: customer.id,
      customerName: customer.name,
      customerCompany: customer.company,
      customerPhone: customer.phone,
      customerAddress: customer.address,
      customerVatNumber: customer.vatNumber,
      customerVatRegistered: customer.vatRegistered,
      issueDate,
      supplyDate,
      dueDate,
      items: lineRes.items,
      vatEnabled,
      vatTreatment,
      discountPercent: roundMoney(discountPercent),
      notes: notes || undefined,
      version: (doc.version || 1) + 1,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === id ? updatedDoc : d)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.updated',
      entityType: 'document',
      entityId: updatedDoc.id,
      details: updatedDoc.number,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, {
      document: { ...updatedDoc, status: deriveDocumentStatus(updatedDoc, getTodayISO(), ws.documents) },
    });
  });

  app.patch('/api/documents/:id/delivery', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const deliveryStatus = req.body?.deliveryStatus;
    if (!isOneOf(deliveryStatus, DELIVERY_STATUSES)) {
      res.status(400).json({ error: 'Invalid delivery status.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.documents.find((d) => d.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const updated: QuoteInvoice = { ...existing, deliveryStatus };
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === id ? updated : d)),
    }));
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.delivery_updated',
      entityType: 'document',
      entityId: id,
      details: `${existing.number}: ${deliveryStatus}`,
      ip: getClientIp(req),
    });
    res.json({ ok: true, document: updated });
  });

  app.post('/api/documents/:id/send', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const docIdx = draft.documents.findIndex((d) => d.id === id);
        if (docIdx === -1) throw new HttpRouteError(404, 'Document not found.');
        const doc = draft.documents[docIdx]!;
        if (doc.status !== 'Draft') {
          throw new HttpRouteError(409, `Document ${doc.number} is already ${doc.status}.`);
        }

        const customer = draft.customers.find((c) => c.id === doc.customerId) || {
          id: doc.customerId,
          name: doc.customerName,
          company: doc.customerCompany,
          phone: doc.customerPhone,
          email: '',
          address: doc.customerAddress,
          vatNumber: doc.customerVatNumber,
          vatRegistered: doc.customerVatRegistered,
          notes: '',
          createdAt: doc.issueDate,
        };

        const sarsCheck = validateSarsCompliance(draft, {
          type: doc.type === 'quote' ? 'quote' : 'invoice',
          status: 'Sent',
          vatEnabled: doc.vatEnabled,
          vatTreatment: doc.vatTreatment,
          items: doc.items,
          discountPercent: doc.discountPercent,
          customer,
        });
        if (!sarsCheck.ok) throw new HttpRouteError(sarsCheck.status, sarsCheck.error);

        let finalItems = doc.items;
        if (doc.type === 'invoice') {
          const stockRes = validateStockAndDeduct(
            draft,
            doc.items,
            doc.number,
            req.auth!.name,
            allowBackorder,
            doc.locationId
          );
          if (!stockRes.ok) throw new HttpRouteError(stockRes.status, stockRes.error);
          draft.products = stockRes.nextProducts;
          draft.stockMovements = [...stockRes.movements, ...draft.stockMovements];
          finalItems = stockRes.updatedItems;
        }

        const updatedDoc: QuoteInvoice = {
          ...doc,
          items: finalItems,
          status: 'Sent',
          deliveryStatus: doc.type === 'invoice' ? doc.deliveryStatus || 'Sent' : doc.deliveryStatus,
          issuedAt: new Date().toISOString(),
          version: (doc.version || 1) + 1,
        };
        draft.documents[docIdx] = updatedDoc;
        return { updatedDoc, allDocs: draft.documents };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.sent',
        entityType: 'document',
        entityId: txRes.updatedDoc.id,
        details: txRes.updatedDoc.number,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, {
        document: { ...txRes.updatedDoc, status: deriveDocumentStatus(txRes.updatedDoc, getTodayISO(), txRes.allDocs) },
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/documents/:id/convert', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const quoteId = sanitizeText(req.params.id, 80);
    const confirmExpired = req.body?.confirmExpired === true;
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const quoteIdx = draft.documents.findIndex((d) => d.id === quoteId && d.type === 'quote');
        if (quoteIdx === -1) throw new HttpRouteError(404, 'Quote not found.');
        const quote = draft.documents[quoteIdx]!;

        const derivedQuoteStatus = deriveDocumentStatus(quote, getTodayISO(), draft.documents);
        if (derivedQuoteStatus === 'Draft') {
          throw new HttpRouteError(400, 'Draft quotes must be sent before they can be converted into an invoice.');
        }
        if (derivedQuoteStatus === 'Converted') {
          throw new HttpRouteError(409, 'This quote has already been converted.');
        }
        if (derivedQuoteStatus === 'Voided') {
          throw new HttpRouteError(409, 'Voided quotes cannot be converted.');
        }
        if (derivedQuoteStatus === 'Expired' && !confirmExpired) {
          throw new HttpRouteError(409, 'This quote has expired. Confirm conversion explicitly to issue an invoice.', {
            requiresExpiredConfirm: true,
          });
        }

        const customer = draft.customers.find((c) => c.id === quote.customerId) || {
          id: quote.customerId,
          name: quote.customerName,
          company: quote.customerCompany,
          phone: quote.customerPhone,
          email: '',
          address: quote.customerAddress,
          vatNumber: quote.customerVatNumber,
          vatRegistered: quote.customerVatRegistered,
          notes: '',
          createdAt: quote.issueDate,
        };

        const sarsCheck = validateSarsCompliance(draft, {
          type: 'invoice',
          status: 'Sent',
          vatEnabled: quote.vatEnabled,
          vatTreatment: quote.vatTreatment,
          items: quote.items,
          discountPercent: quote.discountPercent,
          customer,
        });
        if (!sarsCheck.ok) throw new HttpRouteError(sarsCheck.status, sarsCheck.error);

        const seq = allocateUniqueSeqNumber(
          draft.documents.filter((d) => d.type === 'invoice').map((d) => d.number),
          draft.settings.invoicePrefix,
          'INV',
          draft.settings.nextInvoiceNumber || draft.documents.filter((d) => d.type === 'invoice').length + 1
        );

        const stockRes = validateStockAndDeduct(
          draft,
          quote.items,
          seq.number,
          req.auth!.name,
          allowBackorder,
          quote.locationId
        );
        if (!stockRes.ok) throw new HttpRouteError(stockRes.status, stockRes.error);

        const today = getTodayISO();
        const newInvoice: QuoteInvoice = {
          ...quote,
          id: `doc-${crypto.randomUUID()}`,
          type: 'invoice',
          number: seq.number,
          items: stockRes.updatedItems,
          issueDate: today,
          supplyDate: today,
          dueDate: addDaysToISO(today, 14),
          status: 'Sent',
          deliveryStatus: 'Sent',
          payments: [],
          issuedAt: new Date().toISOString(),
          convertedFromQuoteId: quote.id,
          version: 1,
        };

        draft.documents[quoteIdx] = { ...quote, status: 'Converted' };
        draft.documents = [newInvoice, ...draft.documents];
        draft.products = stockRes.nextProducts;
        draft.stockMovements = [...stockRes.movements, ...draft.stockMovements];
        draft.settings.nextInvoiceNumber = seq.nextCounter;
        return { quote, newInvoice };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.converted',
        entityType: 'document',
        entityId: txRes.newInvoice.id,
        details: `${txRes.quote.number} -> ${txRes.newInvoice.number}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 201, { invoice: txRes.newInvoice });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/documents/:id/pay', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'payments', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const docId = sanitizeText(req.params.id, 80);
    const method = req.body?.method;
    const reference = sanitizeText(req.body?.reference, 80);
    const payDate = isValidISODate(req.body?.date) ? req.body.date : getTodayISO();
    const allowDuplicate = req.body?.allowDuplicate === true;

    if (!isOneOf(method, PAYMENT_METHODS)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid payment method.' });
      return;
    }

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const docIdx = draft.documents.findIndex((d) => d.id === docId && d.type === 'invoice');
        if (docIdx === -1) throw new HttpRouteError(404, 'Invoice not found.');
        const doc = draft.documents[docIdx]!;

        const currentStatus = deriveDocumentStatus(doc, getTodayISO(), draft.documents);
        if (!['Sent', 'Overdue', 'Partially Paid'].includes(currentStatus)) {
          throw new HttpRouteError(409, `Payments cannot be recorded on an invoice with status "${currentStatus}".`);
        }

        const balance = getDocumentBalance(doc, draft.documents);
        if (balance.balanceDue <= 0) {
          throw new HttpRouteError(409, 'Invoice is already settled in full (including any credit notes).');
        }

        const requestedAmount =
          req.body?.amount !== undefined ? parseBoundedNumber(req.body.amount, 0.01, balance.balanceDue) : balance.balanceDue;
        if (requestedAmount === null) {
          throw new HttpRouteError(
            400,
            `Payment amount must be between R 0.01 and the outstanding net balance of R ${balance.balanceDue.toFixed(2)}.`
          );
        }

        const paymentAmount = roundMoney(requestedAmount);
        const paymentAmtCents = roundHalfUpCents(paymentAmount);
        const finalRef = reference || doc.number;

        if (!allowDuplicate) {
          const dup = (doc.payments || []).find(
            (p) =>
              !p.reversed &&
              !p.isRefund &&
              roundHalfUpCents(p.amount) === paymentAmtCents &&
              p.method === method &&
              p.date === payDate &&
              (p.reference || doc.number).toLowerCase() === finalRef.toLowerCase()
          );
          if (dup) {
            throw new HttpRouteError(
              409,
              'Duplicate payment detected (matching invoice, amount, method, date, and reference). Confirm duplicate override if intentional.',
              { duplicatePaymentId: dup.id, requiresDuplicateConfirm: true }
            );
          }
        }

        const payment: DocumentPayment = {
          id: `pay-${crypto.randomUUID()}`,
          amount: paymentAmount,
          method,
          date: payDate,
          reference: finalRef,
          recordedBy: req.auth!.name,
        };

        const nextPayments = [...(doc.payments || []), payment];
        const updatedCandidate: QuoteInvoice = {
          ...doc,
          payments: nextPayments,
          paymentMethod: method,
        };
        const newBalance = getDocumentBalance(updatedCandidate, draft.documents);
        const fullyPaid = newBalance.balanceCents <= 0;
        const nextStatus = fullyPaid ? ('Paid' as const) : ('Partially Paid' as const);
        const finalDoc: QuoteInvoice = {
          ...updatedCandidate,
          status: nextStatus,
          paidAt: fullyPaid ? payDate : undefined,
        };
        draft.documents[docIdx] = finalDoc;
        return { doc, finalDoc, payment, nextStatus };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'payment.recorded',
        entityType: 'document',
        entityId: txRes.doc.id,
        details: `${txRes.doc.number}: R ${txRes.payment.amount.toFixed(2)} via ${txRes.payment.method} (${txRes.nextStatus})`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, {
        ok: true,
        document: txRes.finalDoc,
        payment: txRes.payment,
      });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/documents/:id/payments/:paymentId/reverse', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'payment_reversal', 'create')) {
      res.status(403).json({ error: 'Only workspace owners may reverse or refund recorded payments.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const docId = sanitizeText(req.params.id, 80);
    const paymentId = sanitizeText(req.params.paymentId, 80);
    const mode = req.body?.mode === 'refund' ? 'refund' : 'reversal';
    const reason = sanitizeText(req.body?.reason, 220);
    const refundMethod = isOneOf(req.body?.method, PAYMENT_METHODS) ? req.body.method : undefined;

    if (!reason || reason.length < 3) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please provide a reason for the payment reversal or refund.' });
      return;
    }

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const docIdx = draft.documents.findIndex((d) => d.id === docId && d.type === 'invoice');
        if (docIdx === -1) throw new HttpRouteError(404, 'Invoice not found.');
        const doc = draft.documents[docIdx]!;
        if (doc.status === 'Voided') {
          throw new HttpRouteError(409, 'Cannot modify payments on an already voided invoice.');
        }

        const existingPayments = [...(doc.payments || [])];
        const payIdx = existingPayments.findIndex((p) => p.id === paymentId);
        if (payIdx === -1) throw new HttpRouteError(404, 'Payment record not found.');
        const targetPayment = existingPayments[payIdx]!;
        if (targetPayment.reversed || targetPayment.isRefund || targetPayment.amount <= 0) {
          throw new HttpRouteError(409, 'This payment has already been reversed or is itself a refund.');
        }

        const today = getTodayISO();
        if (mode === 'reversal') {
          existingPayments[payIdx] = {
            ...targetPayment,
            reversed: true,
            reversedAt: today,
            reversedBy: req.auth!.name,
            reversalReason: reason,
          };
        } else {
          const alreadyRefundedOnThis = existingPayments
            .filter((p) => p.refundedPaymentId === paymentId && !p.reversed)
            .reduce((s, p) => s + Math.abs(roundHalfUpCents(p.amount)), 0);
          const remainingRefundableR = centsToRands(Math.max(0, roundHalfUpCents(targetPayment.amount) - alreadyRefundedOnThis));
          if (remainingRefundableR <= 0) {
            throw new HttpRouteError(409, 'This payment has already been refunded in full.');
          }
          const refundAmt =
            req.body?.amount !== undefined
              ? parseBoundedNumber(req.body.amount, 0.01, remainingRefundableR)
              : remainingRefundableR;
          if (refundAmt === null) {
            throw new HttpRouteError(400, `Refund amount must be between R 0.01 and R ${remainingRefundableR.toFixed(2)}.`);
          }
          existingPayments.push({
            id: `pay-${crypto.randomUUID()}`,
            amount: -roundMoney(refundAmt),
            method: refundMethod || targetPayment.method,
            date: today,
            reference: sanitizeText(req.body?.reference, 80) || `REFUND-${targetPayment.reference || doc.number}`,
            recordedBy: req.auth!.name,
            isRefund: true,
            refundedPaymentId: paymentId,
            reversalReason: reason,
          });
        }

        const candidate: QuoteInvoice = {
          ...doc,
          status: 'Sent',
          payments: existingPayments,
        };
        const nextStatus = deriveDocumentStatus(candidate, today, draft.documents);
        const finalDoc: QuoteInvoice = {
          ...candidate,
          status: nextStatus,
          paidAt: nextStatus === 'Paid' ? doc.paidAt : undefined,
        };
        draft.documents[docIdx] = finalDoc;
        return { finalDoc, targetPayment, nextStatus };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: mode === 'refund' ? 'payment.refunded' : 'payment.reversed',
        entityType: 'document',
        entityId: docId,
        details: `${txRes.finalDoc.number}: ${mode} of R ${txRes.targetPayment.amount.toFixed(2)} (${reason}) -> ${txRes.nextStatus}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: txRes.finalDoc });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.get('/api/reconciliation', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'read')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    const todayISO = getTodayISO();
    const activeInvoices = ws.documents.filter(
      (d) => d.type === 'invoice' && d.status !== 'Draft' && d.status !== 'Voided'
    );

    let totalInvoicedCents = 0;
    let totalCreditedCents = 0;
    let netReceivableCents = 0;
    let totalCollectedCents = 0;
    let totalReversedCents = 0;
    let totalRefundedCents = 0;
    let outstandingCents = 0;

    const rows = activeInvoices.map((inv) => {
      const derivedStatus = deriveDocumentStatus(inv, todayISO, ws.documents);
      const bal = getDocumentBalance(inv, ws.documents);
      const creditSummary = getInvoiceCreditSummary(inv, ws.documents);
      totalInvoicedCents += bal.totalCents;
      totalCreditedCents += bal.creditedCents;
      netReceivableCents += bal.netTotalCents;
      totalCollectedCents += bal.paidCents;
      totalReversedCents += bal.reversedCents;
      totalRefundedCents += bal.refundedCents;
      outstandingCents += bal.balanceCents;

      return {
        documentId: inv.id,
        number: inv.number,
        issueDate: inv.issueDate,
        dueDate: inv.dueDate,
        customerName: inv.customerCompany || inv.customerName,
        status: derivedStatus,
        total: bal.total,
        creditedAmount: bal.creditedAmount,
        netTotal: bal.netTotal,
        paidAmount: bal.paidAmount,
        reversedAmount: bal.reversedAmount,
        refundedAmount: bal.refundedAmount,
        balanceDue: bal.balanceDue,
        paymentCount: (inv.payments || []).length,
        creditNoteCount: creditSummary.creditNoteCount,
      };
    });

    res.json({
      summary: {
        totalInvoiced: centsToRands(totalInvoicedCents),
        totalCredited: centsToRands(totalCreditedCents),
        netReceivable: centsToRands(netReceivableCents),
        totalCollected: centsToRands(totalCollectedCents),
        totalReversed: centsToRands(totalReversedCents),
        totalRefunded: centsToRands(totalRefundedCents),
        outstanding: centsToRands(outstandingCents),
      },
      rows,
    });
  });

  app.post('/api/documents/:id/void', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'document_void', 'create')) {
      res.status(403).json({ error: 'Only workspace owners may void documents.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const docId = sanitizeText(req.params.id, 80);
    const reason = sanitizeText(req.body?.reason, 220);
    const disposition: VoidDisposition = isOneOf(req.body?.disposition, VOID_DISPOSITIONS)
      ? req.body.disposition
      : 'cancelled';
    const reversePayments = Boolean(req.body?.reversePayments);
    const partialReturnLines = Array.isArray(req.body?.partialReturnLines)
      ? (req.body.partialReturnLines as Array<{ lineId?: unknown; quantity?: unknown }>)
      : [];

    if (!reason || reason.length < 3) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please provide a reason for voiding this document.' });
      return;
    }

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const docIdx = draft.documents.findIndex((d) => d.id === docId);
        if (docIdx === -1) throw new HttpRouteError(404, 'Document not found.');
        const doc = draft.documents[docIdx]!;
        if (doc.status === 'Voided') {
          throw new HttpRouteError(409, 'Document is already voided.');
        }

        const linkedCredits = draft.documents.filter(
          (d) => d.type === 'credit_note' && d.creditForDocumentId === doc.id && d.status !== 'Voided'
        );
        if (linkedCredits.length > 0 && disposition !== 'credit_note_issued') {
          throw new HttpRouteError(
            409,
            `Invoice ${doc.number} has ${linkedCredits.length} active credit note(s). Use disposition "credit_note_issued" or void the credit note first.`
          );
        }
        if (disposition === 'credit_note_issued' && linkedCredits.length === 0) {
          throw new HttpRouteError(409, 'Cannot void with disposition "credit_note_issued" when no active credit note exists.');
        }

        const activePaidCents = (doc.payments || [])
          .filter((p) => !p.reversed && !p.isRefund)
          .reduce((s, p) => s + roundHalfUpCents(p.amount), 0);

        if (activePaidCents > 0 && !reversePayments && disposition !== 'refund_issued') {
          throw new HttpRouteError(
            409,
            'Cannot void an invoice with active recorded payments. Reverse or refund payments first, or confirm payment reversal.',
            { hasActivePayments: true }
          );
        }

        const today = getTodayISO();
        const nextPayments = reversePayments
          ? (doc.payments || []).map((p) =>
              !p.reversed
                ? { ...p, reversed: true, reversedAt: today, reversedBy: req.auth!.name, reversalReason: `Voided: ${reason}` }
                : p
            )
          : doc.payments;

        const creditSummary = getInvoiceCreditSummary(doc, draft.documents);
        const wasStockDeducted = doc.type === 'invoice' && doc.status !== 'Draft';
        const restockLineMap = new Map<string, number>();

        if (wasStockDeducted) {
          if (disposition === 'not_dispatched' || disposition === 'goods_returned') {
            for (const li of doc.items) {
              const alreadyRestocked = creditSummary.restockedByLineId[li.id] || 0;
              const remainingToRestock = Math.max(0, Math.round((li.quantity - alreadyRestocked) * 1000) / 1000);
              if (remainingToRestock > 0) restockLineMap.set(li.id, remainingToRestock);
            }
          } else if (disposition === 'partial_returned') {
            if (partialReturnLines.length === 0) {
              throw new HttpRouteError(400, 'Specify returned line quantities for partial_returned void disposition.');
            }
            for (const pr of partialReturnLines) {
              const lineId = sanitizeText(pr.lineId, 80);
              const qty = parseBoundedNumber(pr.quantity, 0.001, 100_000);
              const orig = doc.items.find((i) => i.id === lineId);
              if (!orig || qty === null) {
                throw new HttpRouteError(400, 'Invalid line item in partial return quantities.');
              }
              const alreadyRestocked = creditSummary.restockedByLineId[orig.id] || 0;
              const maxAllowed = Math.max(0, Math.round((orig.quantity - alreadyRestocked) * 1000) / 1000);
              if (qty > maxAllowed + 1e-6) {
                throw new HttpRouteError(
                  409,
                  `Cannot return ${qty} of "${orig.description}" (only ${maxAllowed} unreturned unit(s) remain).`
                );
              }
              restockLineMap.set(orig.id, qty);
            }
          }
          // NOTE: 'cancelled', 'refund_issued', and 'credit_note_issued' intentionally do NOT auto-restore inventory!
        }

        const qtyByProduct = new Map<string, number>();
        const voidRestockQuantities: Record<string, number> = {};
        for (const li of doc.items) {
          const rq = restockLineMap.get(li.id) || 0;
          if (rq > 0) {
            voidRestockQuantities[li.id] = rq;
            if (li.productId) {
              qtyByProduct.set(li.productId, Math.round(((qtyByProduct.get(li.productId) || 0) + rq) * 1000) / 1000);
            }
          }
        }

        const locId = doc.locationId || getPrimaryLocationId(draft);
        const restockMovements: StockMovement[] = [];
        const nextProducts = draft.products.map((prod) => {
          const restore = qtyByProduct.get(prod.id);
          if (!restore || prod.isService) return prod;
          const nextLocStock = { ...(prod.locationStock || { [getPrimaryLocationId(draft)]: prod.quantity }) };
          nextLocStock[locId] = Math.round(((nextLocStock[locId] ?? prod.quantity) + restore) * 1000) / 1000;
          restockMovements.push({
            id: `mov-${crypto.randomUUID()}`,
            productId: prod.id,
            productName: prod.name,
            type: 'in',
            quantityChange: restore,
            reason: `Voided ${doc.number} (${disposition.replace(/_/g, ' ')})`,
            date: today,
            recordedBy: req.auth!.name,
            locationId: locId,
            unitCost: prod.cost,
            referenceType: 'void',
            referenceId: doc.id,
          });
          return {
            ...prod,
            quantity: Math.round((prod.quantity + restore) * 1000) / 1000,
            locationStock: nextLocStock,
            version: (prod.version || 1) + 1,
          };
        });

        const nextDeliveryStatus: DeliveryStatus | undefined =
          doc.type === 'invoice'
            ? disposition === 'goods_returned'
              ? 'Returned'
              : disposition === 'partial_returned'
              ? 'Partially Returned'
              : doc.deliveryStatus
            : doc.deliveryStatus;

        const voidedDoc: QuoteInvoice = {
          ...doc,
          status: 'Voided',
          payments: nextPayments,
          deliveryStatus: nextDeliveryStatus,
          voidReason: reason,
          voidedAt: today,
          voidedBy: req.auth!.name,
          voidDisposition: disposition,
          restockedOnVoid: restockMovements.length > 0,
          voidRestockQuantities: Object.keys(voidRestockQuantities).length > 0 ? voidRestockQuantities : undefined,
        };

        draft.documents[docIdx] = voidedDoc;
        draft.products = nextProducts;
        draft.stockMovements = [...restockMovements, ...draft.stockMovements];
        return { voidedDoc, restockedCount: restockMovements.length };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.voided',
        entityType: 'document',
        entityId: docId,
        details: `${txRes.voidedDoc.number} (${disposition}, restocked=${txRes.restockedCount}): ${reason}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: txRes.voidedDoc });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.post('/api/documents/:id/credit-note', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'credit_note', 'create')) {
      res.status(403).json({ error: 'Only workspace owners may issue credit notes.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const docId = sanitizeText(req.params.id, 80);
    const reason = sanitizeText(req.body?.reason, 220) || 'Credit note issued';
    const restockItems = Boolean(req.body?.restockItems);
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : undefined;
    const partialAmountRaw = req.body?.amount !== undefined ? parseBoundedNumber(req.body.amount, 0.01, 10_000_000) : undefined;
    const requestedKind = isOneOf(req.body?.kind, ['full', 'partial', 'line_item'] as const)
      ? req.body.kind
      : rawItems && rawItems.length > 0
      ? 'line_item'
      : partialAmountRaw !== undefined
      ? 'partial'
      : 'full';

    const refundMethod = isOneOf(req.body?.refundMethod, PAYMENT_METHODS) ? req.body.refundMethod : undefined;
    const refundReference = sanitizeText(req.body?.refundReference, 80) || undefined;
    const refundDate = isValidISODate(req.body?.refundDate) ? req.body.refundDate : undefined;
    const rawRefundAmount =
      req.body?.refundAmount !== undefined ? parseBoundedNumber(req.body.refundAmount, 0, 10_000_000) : undefined;

    if (req.body?.amount !== undefined && partialAmountRaw === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid partial credit amount.' });
      return;
    }

    try {
      const txRes = runTenantTransaction(req.auth!.tenantId, (draft) => {
        const invIdx = draft.documents.findIndex((d) => d.id === docId && d.type === 'invoice');
        if (invIdx === -1) throw new HttpRouteError(404, 'Invoice not found.');
        const invoice = draft.documents[invIdx]!;
        if (invoice.status === 'Draft' || invoice.status === 'Voided') {
          throw new HttpRouteError(409, 'Credit notes can only be issued against active Sent, Partially Paid, or Paid invoices.');
        }

        const invTotals = calcDocumentTotals(invoice);
        const creditSummary = getInvoiceCreditSummary(invoice, draft.documents);
        const remainingCreditableCents = Math.max(0, invTotals.totalCents - creditSummary.creditedTotalCents);

        if (creditSummary.hasFullCreditNote || remainingCreditableCents <= 0) {
          throw new HttpRouteError(409, `Invoice ${invoice.number} has already been credited in full.`);
        }

        const seq = allocateUniqueSeqNumber(
          draft.documents.filter((d) => d.type === 'credit_note').map((d) => d.number),
          draft.settings.creditNotePrefix,
          'CN',
          draft.settings.nextCreditNoteNumber || draft.documents.filter((d) => d.type === 'credit_note').length + 1
        );
        const today = getTodayISO();

        let creditItems: LineItem[] = [];
        let creditDiscountPercent = invoice.discountPercent;
        const restockByProduct = new Map<string, number>();

        if (requestedKind === 'full') {
          for (const orig of invoice.items) {
            const alreadyCredited = creditSummary.creditedByLineId[orig.id] || 0;
            const remainingQty = Math.round((orig.quantity - alreadyCredited) * 1000) / 1000;
            if (remainingQty <= 0) continue;

            let lineRestockQty = 0;
            if (restockItems) {
              const alreadyRestocked = creditSummary.restockedByLineId[orig.id] || 0;
              const maxRestock = Math.max(0, Math.round((orig.quantity - alreadyRestocked) * 1000) / 1000);
              lineRestockQty = Math.min(remainingQty, maxRestock);
              if (lineRestockQty > 0 && orig.productId) {
                restockByProduct.set(
                  orig.productId,
                  Math.round(((restockByProduct.get(orig.productId) || 0) + lineRestockQty) * 1000) / 1000
                );
              }
            }

            creditItems.push({
              ...orig,
              id: `li-${crypto.randomUUID()}`,
              quantity: remainingQty,
              sourceLineId: orig.id,
              restockQty: lineRestockQty > 0 ? lineRestockQty : undefined,
            });
          }
          if (creditItems.length === 0) {
            throw new HttpRouteError(409, 'All line quantities on this invoice have already been credited.');
          }
          if (restockItems && restockByProduct.size === 0 && invoice.items.some((i) => Boolean(i.productId))) {
            // Check if all physical products were already restocked
            const anyPhysical = invoice.items.some((i) => {
              const p = draft.products.find((pr) => pr.id === i.productId);
              return p && !p.isService;
            });
            if (anyPhysical) {
              throw new HttpRouteError(409, 'All physical units on this invoice have already been restocked.');
            }
          }
        } else if (requestedKind === 'line_item') {
          if (!rawItems || rawItems.length === 0) {
            throw new HttpRouteError(400, 'Select at least one line item for a line-item credit note.');
          }
          for (const raw of rawItems) {
            const item = raw as Record<string, unknown>;
            const sourceLineId = sanitizeText(item.sourceLineId, 80);
            const orig = invoice.items.find((i) => i.id === sourceLineId);
            if (!orig) {
              throw new HttpRouteError(400, 'Each credit line must reference an existing invoice line.');
            }
            const qty = parseBoundedNumber(item.quantity, 0.001, 100_000);
            if (qty === null) {
              throw new HttpRouteError(400, 'Credit line quantity must be greater than zero.');
            }
            const alreadyCredited = creditSummary.creditedByLineId[orig.id] || 0;
            const remainingQty = Math.round((orig.quantity - alreadyCredited) * 1000) / 1000;
            if (qty > remainingQty + 1e-6) {
              throw new HttpRouteError(
                409,
                `Cannot credit ${qty} of "${orig.description}": only ${remainingQty} remaining uncredited unit(s).`
              );
            }

            const reqRestock =
              item.restockQty !== undefined
                ? parseBoundedNumber(item.restockQty, 0, qty)
                : restockItems
                ? qty
                : 0;
            if (reqRestock === null) {
              throw new HttpRouteError(400, `Invalid restock quantity for "${orig.description}".`);
            }
            if (reqRestock > 0) {
              const alreadyRestocked = creditSummary.restockedByLineId[orig.id] || 0;
              const maxRestock = Math.max(0, Math.round((orig.quantity - alreadyRestocked) * 1000) / 1000);
              if (reqRestock > maxRestock + 1e-6) {
                throw new HttpRouteError(
                  409,
                  `Cannot restock ${reqRestock} of "${orig.description}": only ${maxRestock} unreturned unit(s) remain.`
                );
              }
              if (orig.productId) {
                restockByProduct.set(
                  orig.productId,
                  Math.round(((restockByProduct.get(orig.productId) || 0) + reqRestock) * 1000) / 1000
                );
              }
            }

            creditItems.push({
              ...orig,
              id: `li-${crypto.randomUUID()}`,
              quantity: Math.round(qty * 1000) / 1000,
              vatTreatment: resolveLineVatTreatment(orig, invoice),
              sourceLineId: orig.id,
              restockQty: reqRestock > 0 ? Math.round(reqRestock * 1000) / 1000 : undefined,
            });
          }
        } else {
          // Partial value credit note
          const reqAmountCents = partialAmountRaw ? roundHalfUpCents(partialAmountRaw) : 0;
          if (reqAmountCents <= 0) {
            throw new HttpRouteError(400, 'Partial credit note requires a positive credit amount.');
          }
          if (reqAmountCents > remainingCreditableCents) {
            throw new HttpRouteError(
              409,
              `Partial credit (R ${centsToRands(reqAmountCents).toFixed(2)}) exceeds remaining creditable balance of R ${centsToRands(remainingCreditableCents).toFixed(2)}.`
            );
          }
          const hasStandardVat = invTotals.vatCents > 0;
          let exclCents = hasStandardVat ? Math.round(reqAmountCents / 1.15) : reqAmountCents;
          if (hasStandardVat) {
            // Pick best integer cent subtotal whose +15% lands closest to reqAmountCents without exceeding remainingCreditableCents
            const candidates = [exclCents - 1, exclCents, exclCents + 1].filter((c) => c >= 0);
            for (const c of candidates) {
              const tot = c + Math.round(c * 0.15);
              if (tot === reqAmountCents || (tot <= remainingCreditableCents && Math.abs(tot - reqAmountCents) <= 1)) {
                exclCents = c;
                if (tot === reqAmountCents) break;
              }
            }
          }
          creditDiscountPercent = 0;
          creditItems = [
            {
              id: `li-${crypto.randomUUID()}`,
              description: `Partial Credit Adjustment (${invoice.number}): ${reason}`,
              quantity: 1,
              unitPrice: centsToRands(exclCents),
              costPrice: 0,
              vatTreatment: hasStandardVat ? 'standard' : invoice.vatTreatment || 'non_vatable',
            },
          ];
        }

        const cnTotals = calcDocumentTotals({
          items: creditItems,
          vatEnabled: invoice.vatEnabled,
          vatTreatment: invoice.vatTreatment,
          discountPercent: creditDiscountPercent,
        });

        if (cnTotals.totalCents <= 0) {
          throw new HttpRouteError(400, 'Credit note total must be greater than R 0.00.');
        }
        if (cnTotals.totalCents > remainingCreditableCents + 1) {
          throw new HttpRouteError(
            409,
            `Credit note total (R ${cnTotals.total.toFixed(2)}) exceeds remaining creditable invoice value (R ${centsToRands(remainingCreditableCents).toFixed(2)}).`
          );
        }

        const refundAmount =
          rawRefundAmount !== undefined && rawRefundAmount !== null && rawRefundAmount > 0
            ? roundMoney(rawRefundAmount)
            : refundMethod || refundReference
            ? cnTotals.total
            : undefined;
        if (refundAmount !== undefined && roundHalfUpCents(refundAmount) > cnTotals.totalCents) {
          throw new HttpRouteError(400, 'Refund amount cannot exceed the credit note total.');
        }

        const locId = invoice.locationId || getPrimaryLocationId(draft);
        const movements: StockMovement[] = [];
        const nextProducts = draft.products.map((prod) => {
          const restore = restockByProduct.get(prod.id);
          if (!restore || prod.isService) return prod;
          const nextLocStock = { ...(prod.locationStock || { [getPrimaryLocationId(draft)]: prod.quantity }) };
          nextLocStock[locId] = Math.round(((nextLocStock[locId] ?? prod.quantity) + restore) * 1000) / 1000;
          movements.push({
            id: `mov-${crypto.randomUUID()}`,
            productId: prod.id,
            productName: prod.name,
            type: 'in',
            quantityChange: restore,
            reason: `Credit Note (${seq.number} for ${invoice.number})`,
            date: today,
            recordedBy: req.auth!.name,
            locationId: locId,
            unitCost: prod.cost,
            referenceType: 'credit_note',
            referenceId: seq.number,
          });
          return {
            ...prod,
            quantity: Math.round((prod.quantity + restore) * 1000) / 1000,
            locationStock: nextLocStock,
            version: (prod.version || 1) + 1,
          };
        });

        const creditNote: QuoteInvoice = {
          id: `doc-${crypto.randomUUID()}`,
          type: 'credit_note',
          number: seq.number,
          customerId: invoice.customerId,
          customerName: invoice.customerName,
          customerCompany: invoice.customerCompany,
          customerPhone: invoice.customerPhone,
          customerAddress: invoice.customerAddress,
          customerVatNumber: invoice.customerVatNumber,
          customerVatRegistered: invoice.customerVatRegistered,
          issueDate: today,
          supplyDate: invoice.supplyDate || invoice.issueDate,
          dueDate: today,
          items: creditItems,
          vatEnabled: invoice.vatEnabled,
          vatTreatment: invoice.vatTreatment,
          discountPercent: creditDiscountPercent,
          status: 'Sent',
          notes: `Credit note for ${invoice.number}: ${reason}`,
          creditForDocumentId: invoice.id,
          creditForNumber: invoice.number,
          creditNoteKind: requestedKind,
          restockedItems: movements.length > 0,
          refundMethod,
          refundDate: refundAmount ? refundDate || today : undefined,
          refundReference,
          refundAmount,
          locationId: locId,
        };

        draft.documents = [creditNote, ...draft.documents];
        // Update original invoice delivery & derived status cleanly
        const refreshedInvStatus = deriveDocumentStatus(invoice, today, draft.documents);
        draft.documents = draft.documents.map((d) =>
          d.id === invoice.id
            ? {
                ...d,
                status: refreshedInvStatus,
                deliveryStatus:
                  movements.length > 0
                    ? refreshedInvStatus === 'Paid' && requestedKind === 'full'
                      ? 'Returned'
                      : 'Partially Returned'
                    : d.deliveryStatus,
              }
            : d
        );

        draft.products = nextProducts;
        draft.stockMovements = [...movements, ...draft.stockMovements];
        draft.settings.nextCreditNoteNumber = seq.nextCounter;
        return { creditNote, invoice, cnTotals };
      });

      if (!txRes) {
        sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
        return;
      }

      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.credit_note_issued',
        entityType: 'document',
        entityId: txRes.creditNote.id,
        details: `${txRes.creditNote.number} (${requestedKind}, R ${txRes.cnTotals.total.toFixed(2)}) for ${txRes.invoice.number}: ${reason}`,
        ip: getClientIp(req),
      });

      sendWithIdempotency(req, res, idemKey, 201, { creditNote: txRes.creditNote });
    } catch (err) {
      if (err instanceof HttpRouteError) {
        sendWithIdempotency(req, res, idemKey, err.status, err.payload);
        return;
      }
      throw err;
    }
  });

  app.get('/api/documents/:id/pdf', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    if (!canPerform(req.auth!.role, 'documents', 'read')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const rawDoc = ws?.documents.find((d) => d.id === id);
    if (!ws || !rawDoc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const doc: QuoteInvoice = { ...rawDoc, status: deriveDocumentStatus(rawDoc, getTodayISO(), ws.documents) };
    const pdfSettings = getPdfSettings(ws.settings);
    const logoBuffer = resolveUploadBuffer(ws.settings.logoUrl, req.auth!.tenantId);
    const pdfBuf = await generateDocumentPdfBuffer(doc, pdfSettings, {
      logoBuffer,
      allDocuments: ws.documents,
    });
    const safeName = `${doc.number.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.pdf_downloaded',
      entityType: 'document',
      entityId: doc.id,
      details: `${doc.number} (${safeName})`,
      ip: getClientIp(req),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(pdfBuf);
  }));

  // Expenses
  app.post('/api/expenses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'expenses', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const date = isValidISODate(req.body?.date) ? req.body.date : getTodayISO();
    const category = req.body?.category;
    const supplier = sanitizeText(req.body?.supplier, 140);
    const description = sanitizeText(req.body?.description, 260);
    const amount = parseBoundedNumber(req.body?.amount, 0.01, 10_000_000);
    const rawVat =
      req.body?.vatAmount !== undefined && req.body.vatAmount !== ''
        ? parseBoundedNumber(req.body.vatAmount, 0, 10_000_000)
        : 0;
    const vatTreatment: VatTreatment = isOneOf(req.body?.vatTreatment, VAT_TREATMENTS)
      ? req.body.vatTreatment
      : rawVat && rawVat > 0
      ? 'standard'
      : 'non_vatable';
    const approvalStatus: ExpenseApprovalStatus =
      req.body?.submitForApproval === true || req.body?.approvalStatus === 'Pending'
        ? 'Pending'
        : 'Approved';
    const paid = approvalStatus === 'Approved' ? Boolean(req.body?.paid) : false;
    const receiptName = sanitizeText(req.body?.receiptName, 140) || undefined;
    const receiptDataUrl = validateUploadReference(req.body?.receiptDataUrl, req.auth!.tenantId, 'receipt');

    if (!isOneOf(category, EXPENSE_CATEGORIES) || !supplier || amount === null || rawVat === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Valid category, supplier, and amount are required.' });
      return;
    }
    if (rawVat > amount) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Input VAT cannot exceed the total expense amount.' });
      return;
    }

    const expense: Expense = {
      id: `exp-${crypto.randomUUID()}`,
      date,
      category,
      supplier,
      description: description || `${category} - ${supplier}`,
      amount: roundMoney(amount),
      vatAmount: vatTreatment === 'standard' && rawVat > 0 ? roundMoney(rawVat) : 0,
      vatTreatment,
      paid,
      receiptName,
      receiptDataUrl,
      approvalStatus,
      approvedBy: approvalStatus === 'Approved' ? req.auth!.name : undefined,
      approvedAt: approvalStatus === 'Approved' ? getTodayISO() : undefined,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      expenses: [expense, ...curr.expenses],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'expense.created',
      entityType: 'expense',
      entityId: expense.id,
      details: `${expense.category} - ${expense.supplier}: R ${expense.amount.toFixed(2)} (${approvalStatus})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { expense });
  });

  app.patch('/api/expenses/:id/approve', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'expense_approve', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can approve or decline expenses.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const decision = req.body?.decision;
    const declinedReason = sanitizeText(req.body?.reason, 220) || undefined;
    if (!isOneOf(decision, ['Approved', 'Declined'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Decision must be Approved or Declined.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.expenses.find((e) => e.id === id);
    if (!existing) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Expense not found.' });
      return;
    }

    const today = getTodayISO();
    const updated: Expense = {
      ...existing,
      approvalStatus: decision,
      approvedBy: decision === 'Approved' ? req.auth!.name : undefined,
      approvedAt: decision === 'Approved' ? today : undefined,
      declinedReason: decision === 'Declined' ? declinedReason : undefined,
      paid: decision === 'Declined' ? false : existing.paid,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      expenses: curr.expenses.map((e) => (e.id === id ? updated : e)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: decision === 'Approved' ? 'expense.approved' : 'expense.declined',
      entityType: 'expense',
      entityId: id,
      details: `${existing.supplier}: R ${existing.amount.toFixed(2)}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true, expense: updated });
  });

  app.patch('/api/expenses/:id/toggle-paid', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'expenses', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.expenses.find((e) => e.id === id);
    if (!existing) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Expense not found.' });
      return;
    }

    if (!existing.paid && existing.approvalStatus && existing.approvalStatus !== 'Approved') {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Expenses with approval status "${existing.approvalStatus}" must be approved before being marked paid.`,
      });
      return;
    }

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      expenses: curr.expenses.map((e) => (e.id === id ? { ...e, paid: !e.paid } : e)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'expense.status_toggled',
      entityType: 'expense',
      entityId: id,
      details: `${existing.supplier} marked ${!existing.paid ? 'Paid' : 'Unpaid'}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true, paid: !existing.paid });
  });

  app.post('/api/staff', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'staff', 'create')) {
      res.status(403).json({ error: 'Only workspace owners can create staff profiles.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const name = sanitizeText(req.body?.name, 100);
    const role = sanitizeText(req.body?.role, 80) || 'Staff Member';
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const startDate = isValidISODate(req.body?.startDate) ? req.body.startDate : getTodayISO();
    const leaveBalance =
      req.body?.leaveBalance !== undefined ? parseBoundedNumber(req.body.leaveBalance, 0, 120) : 15;

    if (!name || !isValidEmail(email) || leaveBalance === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Valid staff name, email, and leave balance are required.' });
      return;
    }
    if (rawPhone && !isValidSAPhone(rawPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid South African phone number.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
      return;
    }
    if (ws.staff.some((s) => s.email.toLowerCase() === email)) {
      sendWithIdempotency(req, res, idemKey, 409, { error: `A staff profile already exists for ${email}.` });
      return;
    }

    const created: StaffMember = {
      id: `stf-${crypto.randomUUID()}`,
      name,
      role,
      phone: rawPhone ? formatSAPhone(rawPhone) : '',
      email,
      startDate,
      leaveBalance: Math.round(leaveBalance * 100) / 100,
      clockedIn: false,
      hoursWorkedToday: 0,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      staff: [...curr.staff, created],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'staff.created',
      entityType: 'staff',
      entityId: created.id,
      details: `${created.name} (${created.email})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { staff: created });
  });

  // Staff Clock-in/out & Leave (BCEA accurate)
  app.post('/api/staff/:id/clock', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const canClockAny = canPerform(req.auth!.role, 'staff', 'read');
    const canClockOwn = canPerform(req.auth!.role, 'staff', 'read_own');
    if (!canClockAny && !canClockOwn) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }

    const staffId = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!ws || !member) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }

    if (!canClockAny && member.email.toLowerCase() !== req.auth!.email.toLowerCase()) {
      res.status(403).json({ error: 'Staff can only clock in/out for their own profile.' });
      return;
    }

    const now = new Date();
    const todayISO = getTodayISO(now);
    const nowISO = now.toISOString();

    updateTenantWorkspace(req.auth!.tenantId, (curr) => {
      const entries = [...(curr.timeEntries || [])];
      const openIdx = entries.findIndex((e) => e.staffId === staffId && !e.clockOut);
      if (openIdx >= 0) {
        const open = entries[openIdx]!;
        const startMs = Date.parse(open.clockIn);
        const durationHours = Number.isFinite(startMs)
          ? Math.max(0, Number(((now.getTime() - startMs) / 3_600_000).toFixed(2)))
          : 0;
        entries[openIdx] = {
          ...open,
          clockOut: nowISO,
          durationHours,
        };
      } else {
        const newEntry: TimeEntry = {
          id: `te-${crypto.randomUUID()}`,
          staffId,
          date: todayISO,
          clockIn: nowISO,
        };
        entries.push(newEntry);
      }
      return { ...curr, timeEntries: entries };
    });

    res.json({ ok: true });
  });

  app.post('/api/leave', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const canAny = canPerform(req.auth!.role, 'leave', 'read');
    const canOwn = canPerform(req.auth!.role, 'leave', 'read_own');
    if (!canAny && !canOwn) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const staffId = sanitizeText(req.body?.staffId, 80);
    const type = req.body?.type;
    const startDate = req.body?.startDate;
    const endDate = req.body?.endDate;
    const reason = sanitizeText(req.body?.reason, 220) || 'Leave request';

    if (!isOneOf(type, LEAVE_TYPES) || !isValidISODate(startDate) || !isValidISODate(endDate)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Valid leave type and calendar dates are required.' });
      return;
    }
    if (endDate < startDate) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Leave end date cannot be before start date.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!ws || !member) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Staff member not found.' });
      return;
    }
    if (!canAny && member.email.toLowerCase() !== req.auth!.email.toLowerCase()) {
      sendWithIdempotency(req, res, idemKey, 403, { error: 'Staff can only request leave for themselves.' });
      return;
    }

    const workingDays = countSAWorkingDays(startDate, endDate);
    if (workingDays <= 0) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Selected date range contains 0 South African working days (weekends/public holidays only).',
      });
      return;
    }

    const overlapping = ws.leaveRequests.find(
      (r) =>
        r.staffId === member.id &&
        r.status !== 'Declined' &&
        r.startDate <= endDate &&
        r.endDate >= startDate
    );
    if (overlapping) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Leave dates overlap an existing ${overlapping.status.toLowerCase()} request (${overlapping.startDate} to ${overlapping.endDate}).`,
      });
      return;
    }

    if (type === 'Annual' && workingDays > member.leaveBalance) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `Requested ${workingDays} working day(s) exceeds available annual leave balance (${member.leaveBalance} days).`,
      });
      return;
    }

    const request: LeaveRequest = {
      id: `lv-${crypto.randomUUID()}`,
      staffId: member.id,
      staffName: member.name,
      type,
      startDate,
      endDate,
      days: workingDays,
      reason,
      status: 'Pending',
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      leaveRequests: [request, ...curr.leaveRequests],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'leave.requested',
      entityType: 'leave',
      entityId: request.id,
      details: `${member.name}: ${type} (${workingDays}d, ${startDate} to ${endDate})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { leaveRequest: request });
  });

  app.post('/api/leave/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'leave_decide', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can approve or decline leave requests.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    const decision = req.body?.decision;
    if (!isOneOf(decision, ['Approved', 'Declined'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid decision.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const target = ws?.leaveRequests.find((r) => r.id === id);
    if (!ws || !target) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Leave request not found.' });
      return;
    }
    if (target.status !== 'Pending') {
      sendWithIdempotency(req, res, idemKey, 409, { error: `Leave request has already been ${target.status.toLowerCase()}.` });
      return;
    }

    if (decision === 'Approved' && target.type === 'Annual') {
      const member = ws.staff.find((s) => s.id === target.staffId);
      if (!member || member.leaveBalance < target.days) {
        sendWithIdempotency(req, res, idemKey, 400, {
          error: `Cannot approve: ${target.staffName} only has ${member?.leaveBalance ?? 0} annual leave day(s) remaining.`,
        });
        return;
      }
    }

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      leaveRequests: curr.leaveRequests.map((r) => (r.id === id ? { ...r, status: decision } : r)),
      staff:
        decision === 'Approved' && target.type === 'Annual'
          ? curr.staff.map((s) =>
              s.id === target.staffId ? { ...s, leaveBalance: s.leaveBalance - target.days } : s
            )
          : curr.staff,
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: decision === 'Approved' ? 'leave.approved' : 'leave.declined',
      entityType: 'leave',
      entityId: id,
      details: `${target.staffName}: ${target.type} (${target.days}d)`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true });
  });

  // HR Vault
  app.post('/api/hr/documents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'hr', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const staffId = sanitizeText(req.body?.staffId, 80);
    const docType = req.body?.docType;
    const fileName = sanitizeText(req.body?.fileName, 140) || 'document.pdf';
    const fileSize = sanitizeText(req.body?.fileSize, 32) || 'Uploaded file';
    const fileDataUrl = validateUploadReference(req.body?.fileDataUrl, req.auth!.tenantId, 'hr-doc');

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!member || !isOneOf(docType, HR_DOC_TYPES) || !fileDataUrl) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Valid staff member, HR document type, and uploaded HR file are required.',
      });
      return;
    }

    const hrDoc: HRDocument = {
      id: `hrd-${crypto.randomUUID()}`,
      staffId: member.id,
      staffName: member.name,
      docType,
      fileName,
      uploadedAt: getTodayISO(),
      fileSize,
      fileDataUrl,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      hrDocs: [hrDoc, ...curr.hrDocs],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'hr.document_added',
      entityType: 'hr_document',
      entityId: hrDoc.id,
      details: `${member.name}: ${docType} (${fileName})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { hrDoc });
  });

  app.post('/api/hr/reminders/:id/toggle', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'hr', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const id = sanitizeText(req.params.id, 80);
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      hrReminders: curr.hrReminders.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'hr.reminder_toggled',
      entityType: 'hr_reminder',
      entityId: id,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true });
  });

  // Email Centre (real sending when MAIL_PROVIDER configured, honest manual logging when unconfigured)
  app.post('/api/email', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    if (!canPerform(req.auth!.role, 'email', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const customerId = sanitizeText(req.body?.customerId, 80);
    const subject = sanitizeText(req.body?.subject, 160);
    const body = sanitizeMultilineText(req.body?.body, 4000);
    const templateTag = sanitizeText(req.body?.templateTag, 60) || undefined;
    const attachmentDocId = sanitizeText(req.body?.attachmentDocId, 80) || undefined;
    const logManual = Boolean(req.body?.logManual);

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const customer = ws?.customers.find((c) => c.id === customerId);
    if (!ws || !customer || !subject || !body) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Customer, subject, and message body are required.' });
      return;
    }
    if (!customer.email || !isValidEmail(customer.email)) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `${customer.name} does not have an email address on file. Add their email on the Customers page first.`,
      });
      return;
    }

    let attachmentLabel: string | undefined;
    let pdfAttachments: { filename: string; content: Buffer; contentType: string }[] = [];
    if (attachmentDocId) {
      const targetDoc = ws.documents.find((d) => d.id === attachmentDocId);
      if (targetDoc) {
        const pdfSettings = getPdfSettings(ws.settings);
        const logoBuffer = resolveUploadBuffer(ws.settings.logoUrl, req.auth!.tenantId);
        const pdfBuf = await generateDocumentPdfBuffer(
          { ...targetDoc, status: deriveDocumentStatus(targetDoc, getTodayISO(), ws.documents) },
          pdfSettings,
          { logoBuffer, allDocuments: ws.documents }
        );
        const filename = `${targetDoc.number.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
        attachmentLabel = filename;
        pdfAttachments = [{ filename, content: pdfBuf, contentType: 'application/pdf' }];
      }
    }

    const mailConfigured = mailer.isConfigured();
    if (!mailConfigured && !logManual) {
      sendWithIdempotency(req, res, idemKey, 503, {
        configured: false,
        error: 'Email delivery is not configured on this server. Open in your email app or choose "Log as sent manually".',
      });
      return;
    }

    let status: EmailMessage['status'] = 'logged-only';
    let providerError: string | undefined;

    if (mailConfigured && !logManual) {
      const sendRes = await mailer.sendMail({
        to: customer.email,
        subject,
        text: body,
        replyTo: ws.settings.email || undefined,
        attachments: pdfAttachments,
      });
      if (sendRes.ok) {
        status = 'sent';
      } else {
        status = 'failed';
        providerError = sendRes.error;
      }
    }

    const emailMsg: EmailMessage = {
      id: `em-${crypto.randomUUID()}`,
      customerId: customer.id,
      toEmail: customer.email,
      subject,
      body,
      direction: 'outbound',
      timestamp: nowSASTTimestamp(),
      templateTag,
      attachmentLabel,
      status,
      providerError,
      sentBy: req.auth!.name,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      emailMessages: [emailMsg, ...curr.emailMessages],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: status === 'sent' ? 'email.sent' : status === 'failed' ? 'email.failed' : 'email.logged',
      entityType: 'email',
      entityId: emailMsg.id,
      details: `${customer.email}: ${subject}${attachmentLabel ? ` [${attachmentLabel}]` : ''}`,
      ip: getClientIp(req),
    });

    if (status === 'failed') {
      sendWithIdempotency(req, res, idemKey, 502, {
        error: `Email delivery failed: ${providerError || 'provider error'}`,
        message: emailMsg,
      });
      return;
    }

    sendWithIdempotency(req, res, idemKey, 201, { message: emailMsg });
  }));

  // Business Settings & Team Access
  app.put('/api/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'settings', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can modify business settings.' });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === '__REPLAYED__') return;

    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
      return;
    }

    const nextVatNumber =
      req.body?.vatNumber !== undefined
        ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, '')
        : ws.settings.vatNumber;
    const nextVatRegistered =
      typeof req.body?.vatRegistered === 'boolean'
        ? req.body.vatRegistered
        : ws.settings.vatRegistered !== undefined
        ? ws.settings.vatRegistered
        : Boolean(nextVatNumber);
    const nextRegNumber =
      req.body?.regNumber !== undefined ? sanitizeText(req.body.regNumber, 30) : ws.settings.regNumber;
    const nextPhone =
      req.body?.phone !== undefined ? sanitizeText(req.body.phone, 32) : ws.settings.phone;
    const nextEmail =
      req.body?.email !== undefined ? sanitizeText(req.body.email, 140).toLowerCase() : ws.settings.email;
    const nextBranchCode =
      req.body?.branchCode !== undefined
        ? sanitizeText(req.body.branchCode, 20).replace(/\s+/g, '')
        : ws.settings.branchCode;
    const nextAccountNumberPlain =
      req.body?.accountNumber !== undefined
        ? sanitizeText(req.body.accountNumber, 30).replace(/\s+/g, '')
        : undefined;
    const nextVatDefault =
      typeof req.body?.vatEnabledByDefault === 'boolean'
        ? req.body.vatEnabledByDefault
        : ws.settings.vatEnabledByDefault;

    if (nextVatNumber && !isValidSAVatNumber(nextVatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA VAT number must be 10 digits starting with 4 (e.g. 4190284751).' });
      return;
    }
    if (nextVatRegistered && nextVatDefault && !isValidSAVatNumber(nextVatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Enter a valid 10-digit SA VAT number before enabling VAT by default.' });
      return;
    }
    if (!nextVatRegistered && nextVatDefault) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Enable VAT Registration before turning on VAT by default.' });
      return;
    }
    if (nextRegNumber && !isValidSARegNumber(nextRegNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Company registration number must follow YYYY/NNNNNN/NN (e.g. 2021/482910/07).' });
      return;
    }
    if (nextPhone && !isValidSAPhone(nextPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please enter a valid South African phone number.' });
      return;
    }
    if (nextEmail && !isValidEmail(nextEmail)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid business email address.' });
      return;
    }
    if (nextBranchCode && !isValidBranchCode(nextBranchCode)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'SA bank branch code must be 6 digits.' });
      return;
    }
    if (nextAccountNumberPlain !== undefined && nextAccountNumberPlain && !isValidBankAccountNumber(nextAccountNumberPlain)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Bank account number must be 6 to 16 digits.' });
      return;
    }

    const nextInvCounter =
      req.body?.nextInvoiceNumber !== undefined
        ? parseBoundedNumber(req.body.nextInvoiceNumber, ws.settings.nextInvoiceNumber || 1, 9_999_999)
        : ws.settings.nextInvoiceNumber || 1;
    const nextQuoCounter =
      req.body?.nextQuoteNumber !== undefined
        ? parseBoundedNumber(req.body.nextQuoteNumber, ws.settings.nextQuoteNumber || 1, 9_999_999)
        : ws.settings.nextQuoteNumber || 1;
    const nextCnCounter =
      req.body?.nextCreditNoteNumber !== undefined
        ? parseBoundedNumber(req.body.nextCreditNoteNumber, ws.settings.nextCreditNoteNumber || 1, 9_999_999)
        : ws.settings.nextCreditNoteNumber || 1;
    const materialThreshold =
      req.body?.materialAdjustmentThreshold !== undefined
        ? parseBoundedNumber(req.body.materialAdjustmentThreshold, 0, 10_000_000)
        : ws.settings.materialAdjustmentThreshold ?? 5000;

    if (nextInvCounter === null || nextQuoCounter === null || nextCnCounter === null || materialThreshold === null) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Document sequence counters can only stay equal or move forward, and threshold must be valid.',
      });
      return;
    }

    let nextLogoUrl = ws.settings.logoUrl;
    if (req.body?.logoUrl === '') {
      nextLogoUrl = undefined;
    } else if (typeof req.body?.logoUrl === 'string' && req.body.logoUrl.trim()) {
      const validated = validateUploadReference(req.body.logoUrl, req.auth!.tenantId, 'logo');
      if (!validated) {
        sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid logo reference. Upload a logo image first.' });
        return;
      }
      nextLogoUrl = validated;
    }

    const updatedSettings = {
      ...ws.settings,
      companyName:
        req.body?.companyName !== undefined
          ? sanitizeText(req.body.companyName, 140) || ws.settings.companyName
          : ws.settings.companyName,
      tradingAs:
        req.body?.tradingAs !== undefined ? sanitizeText(req.body.tradingAs, 140) : ws.settings.tradingAs,
      vatRegistered: nextVatRegistered,
      vatNumber: nextVatNumber,
      regNumber: nextRegNumber,
      address: req.body?.address !== undefined ? sanitizeText(req.body.address, 260) : ws.settings.address,
      phone: nextPhone ? formatSAPhone(nextPhone) : '',
      email: nextEmail,
      vatEnabledByDefault: nextVatDefault,
      bankName: req.body?.bankName !== undefined ? sanitizeText(req.body.bankName, 100) : ws.settings.bankName,
      accountName:
        req.body?.accountName !== undefined ? sanitizeText(req.body.accountName, 120) : ws.settings.accountName,
      accountNumber:
        nextAccountNumberPlain !== undefined
          ? encryptSensitiveValue(nextAccountNumberPlain)
          : ws.settings.accountNumber,
      branchCode: nextBranchCode,
      accountType:
        req.body?.accountType !== undefined ? sanitizeText(req.body.accountType, 80) : ws.settings.accountType,
      plan: isOneOf(req.body?.plan, PLANS) ? req.body.plan : ws.settings.plan,
      logoUrl: nextLogoUrl,
      invoicePrefix:
        req.body?.invoicePrefix !== undefined
          ? sanitizeText(req.body.invoicePrefix, 10).toUpperCase() || 'INV'
          : ws.settings.invoicePrefix || 'INV',
      quotePrefix:
        req.body?.quotePrefix !== undefined
          ? sanitizeText(req.body.quotePrefix, 10).toUpperCase() || 'QUO'
          : ws.settings.quotePrefix || 'QUO',
      creditNotePrefix:
        req.body?.creditNotePrefix !== undefined
          ? sanitizeText(req.body.creditNotePrefix, 10).toUpperCase() || 'CN'
          : ws.settings.creditNotePrefix || 'CN',
      nextInvoiceNumber: Math.floor(nextInvCounter),
      nextQuoteNumber: Math.floor(nextQuoCounter),
      nextCreditNoteNumber: Math.floor(nextCnCounter),
      allowBackorder:
        typeof req.body?.allowBackorder === 'boolean' ? req.body.allowBackorder : Boolean(ws.settings.allowBackorder),
      valuationMethod: isOneOf(req.body?.valuationMethod, STOCK_VALUATION_METHODS)
        ? req.body.valuationMethod
        : ws.settings.valuationMethod || 'weighted_average',
      materialAdjustmentThreshold: roundMoney(materialThreshold),
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      settings: updatedSettings,
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'settings.updated',
      entityType: 'settings',
      entityId: req.auth!.tenantId,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, {
      settings: serializeWorkspaceForRole({ ...ws, settings: updatedSettings }, req.auth!).settings,
    });
  });

  app.post('/api/team', requireAuth, signupTeamLimiter, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    if (!canPerform(req.auth!.role, 'team', 'create')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const name = sanitizeText(req.body?.name, 100);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const role = req.body?.role;
    const tempPassword = typeof req.body?.tempPassword === 'string' ? req.body.tempPassword : '';

    if (!name || !isValidEmail(email) || !isOneOf(role, ROLES)) {
      res.status(400).json({ error: 'Valid name, email, and role are required.' });
      return;
    }
    const pwCheck = validatePasswordPolicy(tempPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (findUserByEmail(email)) {
      res.status(409).json({ error: 'Unable to invite that email address (already registered).' });
      return;
    }

    const passwordHash = await hashPassword(tempPassword);
    const member = addTeamUserToTenant(req.auth!.tenantId, {
      name,
      email,
      role,
      passwordHash,
      emailVerified: true,
    });

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'team.user_invited',
      entityType: 'user',
      entityId: member.id,
      details: `${member.email} (${role})`,
      ip: getClientIp(req),
    });

    res.status(201).json({ member });
  }));

  app.patch('/api/team/:id/role', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'team', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    const role = req.body?.role;
    if (!isOneOf(role, ROLES)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    if (targetId === req.auth!.userId && role !== 'owner') {
      res.status(400).json({ error: 'You cannot downgrade your own Owner role.' });
      return;
    }
    const ok = updateTeamMemberRole(req.auth!.tenantId, targetId, role);
    if (!ok) {
      res.status(404).json({ error: 'Team member not found in your workspace.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'team.role_changed',
      entityType: 'user',
      entityId: targetId,
      details: `New role: ${role}`,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.post('/api/team/:id/reset-password', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    if (!canPerform(req.auth!.role, 'team', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    const tempPassword = typeof req.body?.tempPassword === 'string' ? req.body.tempPassword : '';
    const pwCheck = validatePasswordPolicy(tempPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    const target = findUserById(targetId);
    if (!target || target.tenantId !== req.auth!.tenantId) {
      res.status(404).json({ error: 'Team member not found in your workspace.' });
      return;
    }
    const hash = await hashPassword(tempPassword);
    updateUserRecord(targetId, (u) => ({
      ...u,
      passwordHash: hash,
      mustChangePassword: true,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));
    revokeAllUserSessions(targetId);

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'team.password_reset',
      entityType: 'user',
      entityId: targetId,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  }));

  app.post('/api/team/:id/reset-mfa', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'team', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    if (targetId === req.auth!.userId) {
      res.status(400).json({ error: 'Use your Security settings to disable your own authenticator.' });
      return;
    }
    const target = findUserById(targetId);
    if (!target || target.tenantId !== req.auth!.tenantId) {
      res.status(404).json({ error: 'Team member not found in your workspace.' });
      return;
    }
    updateUserRecord(targetId, (u) => ({
      ...u,
      mfaEnabled: false,
      mfaSecretEnc: undefined,
      mfaPendingSecretEnc: undefined,
      mfaLastStep: undefined,
      mfaBackupCodeHashes: undefined,
      tokenVersion: (u.tokenVersion || 1) + 1,
    }));
    revokeAllUserSessions(targetId);

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'team.mfa_reset',
      entityType: 'user',
      entityId: targetId,
      details: target.email,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.patch('/api/team/:id/active', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'team', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    if (typeof req.body?.active !== 'boolean') {
      res.status(400).json({ error: 'Boolean active flag is required.' });
      return;
    }
    if (targetId === req.auth!.userId && req.body.active === false) {
      res.status(400).json({ error: 'You cannot deactivate your own signed-in account.' });
      return;
    }
    const result = setTeamMemberActive(req.auth!.tenantId, targetId, req.body.active);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not update team member status.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: req.body.active ? 'team.user_reactivated' : 'team.user_deactivated',
      entityType: 'user',
      entityId: targetId,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.delete('/api/team/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'team', 'delete')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    if (targetId === req.auth!.userId) {
      res.status(400).json({ error: 'Use Privacy & Legal to delete your own account.' });
      return;
    }
    const result = removeTeamMember(req.auth!.tenantId, targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not remove team member.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'team.user_removed',
      entityType: 'user',
      entityId: targetId,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Security Key Rotation & Audit Log (Owner-only)
  app.post('/api/admin/rotate-encryption-key', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'security', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can trigger encryption key rotation.' });
      return;
    }
    const result = rotateEncryptionKeys(req.auth!.tenantId);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Encryption key rotation unavailable.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'security.encryption_rotated',
      entityType: 'security',
      entityId: result.keyId,
      details: `Key=${result.keyId}; fields=${result.rotatedFieldsCount || 0}; uploads=${result.rotatedUploadsCount || 0}`,
      ip: getClientIp(req),
    });
    res.json(result);
  });

  app.get('/api/audit-logs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'audit', 'read')) {
      res.status(403).json({ error: 'Only workspace owners can view the audit log.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    res.json({ auditLog: ws?.auditLog || [] });
  });

  app.post('/api/audit-events/export', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const reportType = sanitizeText(req.body?.reportType, 60) || 'report';
    const rowCount = parseBoundedNumber(req.body?.rowCount ?? 0, 0, 1_000_000) ?? 0;
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'data.exported',
      entityType: 'export',
      entityId: reportType,
      details: `${reportType} (${Math.round(rowCount)} row(s))`,
      ip: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Privacy & POPIA Compliance
  app.patch('/api/privacy/consent', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const marketingOptIn = Boolean(req.body?.marketingOptIn);
    const acceptPolicy = Boolean(req.body?.acceptPolicy);
    const updated = updateUserConsent(req.auth!.userId, {
      marketingOptIn,
      policyVersion: POLICY_VERSION,
      ip: getClientIp(req),
      userAgent: sanitizeText(req.headers['user-agent'] || '', 240),
      acceptPolicy,
    });
    if (!updated) {
      res.status(404).json({ error: 'User record not found.' });
      return;
    }
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'popia.consent_updated',
      entityType: 'user',
      entityId: req.auth!.userId,
      details: `marketingOptIn=${marketingOptIn}; acceptPolicy=${acceptPolicy}`,
      ip: getClientIp(req),
    });
    const refreshed = findUserById(req.auth!.userId);
    res.json({ consent: updated, user: refreshed ? toAuthUser(refreshed) : undefined });
  });

  app.get('/api/privacy/export', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = findUserById(req.auth!.userId);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!user || !ws) {
      res.status(404).json({ error: 'Data export unavailable.' });
      return;
    }

    const filtered = serializeWorkspaceForRole(ws, req.auth!);
    const uploadsIndex = listUploadsForTenant(req.auth!.tenantId)
      .filter((u) => canAccessUploadPurpose(req.auth!.role, u.purpose))
      .map((u) => ({
        id: u.id,
        purpose: u.purpose,
        originalName: u.originalName,
        mimeType: u.mimeType,
        sizeBytes: u.sizeBytes,
        createdAt: u.createdAt,
      }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'popia.data_exported',
      entityType: 'workspace',
      entityId: req.auth!.tenantId,
      ip: getClientIp(req),
    });

    res.json({
      exportedAt: new Date().toISOString(),
      popiaNotice: 'CentricLabs POPIA Section 23 Personal & Operational Data Export (role-scoped)',
      userAccount: toAuthUser(user),
      workspaceSummary: {
        tenantId: ws.tenantId,
        companyName: ws.settings.companyName,
        role: req.auth!.role,
      },
      data: {
        ...filtered,
        uploadsIndex,
      },
    });
  });

  app.post('/api/privacy/deletion-request', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
    const scope = req.body?.scope;
    const customerId = sanitizeText(req.body?.customerId, 80);
    const reason = sanitizeMultilineText(req.body?.reason, 500) || 'POPIA Section 24 deletion request';
    const confirmed = req.body?.confirmed === true;
    const executeNow = Boolean(req.body?.executeNow);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!isOneOf(scope, ['my-account', 'entire-workspace', 'customer-record'] as const)) {
      res.status(400).json({ error: 'Invalid deletion scope.' });
      return;
    }
    if (!confirmed) {
      res.status(400).json({ error: 'Please tick the confirmation checkbox before proceeding.' });
      return;
    }

    const user = findUserById(req.auth!.userId);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!user || !ws) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (scope === 'customer-record') {
      if (!canPerform(req.auth!.role, 'customers', 'delete')) {
        res.status(403).json({ error: 'Only workspace owners can erase customer records.' });
        return;
      }
      const customer = ws.customers.find((c) => c.id === customerId);
      if (!customer) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }

      if (executeNow) {
        const pwOk = await verifyPassword(password, user.passwordHash);
        if (!pwOk) {
          res.status(401).json({ error: 'Password confirmation failed.' });
          return;
        }
        const anonRes = anonymizeOrDeleteCustomerRecord(req.auth!.tenantId, customer.id);
        const rec = addDeletionRequest(req.auth!.tenantId, {
          requestedByUserId: user.id,
          requestedByName: user.name,
          requestedByEmail: user.email,
          scope,
          targetLabel: `${customer.name}${customer.company ? ` (${customer.company})` : ''}`,
          reason,
          status: 'Completed',
        });
        appendAuditLog(req.auth!.tenantId, {
          actorUserId: user.id,
          actorEmail: user.email,
          actorName: user.name,
          action: 'popia.customer_erased',
          entityType: 'customer',
          entityId: customer.id,
          details: `Retained ${anonRes.retainedFinancialDocCount} anonymised tax document(s)`,
          ip: getClientIp(req),
        });
        res.json({
          ok: true,
          executed: true,
          retainedFinancialDocCount: anonRes.retainedFinancialDocCount,
          request: rec,
        });
        return;
      }

      const rec = addDeletionRequest(req.auth!.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: customer.name,
        reason,
        status: 'Pending Review',
      });
      appendAuditLog(req.auth!.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'popia.deletion_requested',
        entityType: 'customer',
        entityId: customer.id,
        details: `Reference ${rec?.reference || ''}`,
        ip: getClientIp(req),
      });
      res.status(201).json({ ok: true, executed: false, request: rec });
      return;
    }

    if (scope === 'entire-workspace') {
      if (req.auth!.role !== 'owner') {
        res.status(403).json({ error: 'Only a workspace owner can delete the entire business workspace.' });
        return;
      }
      if (executeNow) {
        const pwOk = await verifyPassword(password, user.passwordHash);
        if (!pwOk) {
          res.status(401).json({ error: 'Password confirmation failed.' });
          return;
        }
        addDeletionRequest(req.auth!.tenantId, {
          requestedByUserId: user.id,
          requestedByName: user.name,
          requestedByEmail: user.email,
          scope,
          targetLabel: ws.settings.companyName,
          reason,
          status: 'Completed',
        });
        deleteTenantWorkspace(req.auth!.tenantId);
        clearSessionCookie(req, res);
        res.json({ ok: true, executed: true, signedOut: true });
        return;
      }

      const rec = addDeletionRequest(req.auth!.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: ws.settings.companyName,
        reason,
        status: 'Pending Review',
      });
      appendAuditLog(req.auth!.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: 'popia.deletion_requested',
        entityType: 'workspace',
        entityId: req.auth!.tenantId,
        details: `Reference ${rec?.reference || ''}`,
        ip: getClientIp(req),
      });
      res.status(201).json({ ok: true, executed: false, request: rec });
      return;
    }

    // scope === 'my-account'
    const tenantUsers = listTenantUsers(req.auth!.tenantId);
    if (executeNow) {
      const pwOk = await verifyPassword(password, user.passwordHash);
      if (!pwOk) {
        res.status(401).json({ error: 'Password confirmation failed.' });
        return;
      }
      if (tenantUsers.length > 1 && user.role === 'owner') {
        const otherOwners = tenantUsers.filter((u) => u.id !== user.id && u.role === 'owner' && u.active !== false);
        if (otherOwners.length === 0) {
          res.status(409).json({
            error: 'Assign another active Owner in Settings before deleting your account, or choose "Erase Entire Workspace".',
          });
          return;
        }
      }
      addDeletionRequest(req.auth!.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: user.email,
        reason,
        status: 'Completed',
      });
      const delRes = deleteUserAccountById(user.id, req.auth!.tenantId);
      if (!delRes.ok) {
        res.status(409).json({ error: delRes.error || 'Could not delete account.' });
        return;
      }
      clearSessionCookie(req, res);
      res.json({ ok: true, executed: true, signedOut: true, workspaceDeleted: delRes.workspaceDeleted });
      return;
    }

    const rec = addDeletionRequest(req.auth!.tenantId, {
      requestedByUserId: user.id,
      requestedByName: user.name,
      requestedByEmail: user.email,
      scope,
      targetLabel: user.email,
      reason,
      status: 'Pending Review',
    });
    appendAuditLog(req.auth!.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: 'popia.deletion_requested',
      entityType: 'user',
      entityId: user.id,
      details: `Reference ${rec?.reference || ''}`,
      ip: getClientIp(req),
    });
    res.status(201).json({ ok: true, executed: false, request: rec });
  }));

  // Structured JSON 404 for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global safe error handler (never leaks stack traces or raw internals)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const errObj = err as { type?: string; status?: number };
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (err instanceof SyntaxError || errObj?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (err instanceof DecryptionError) {
      console.error(`[${(req as AuthenticatedRequest).requestId || 'err'}] DecryptionError:`, err.message);
      res.status(500).json({ error: 'Encrypted workspace data could not be unlocked.' });
      return;
    }
    console.error(`[${(req as AuthenticatedRequest).requestId || 'err'}] Unhandled error:`, err);
    res.status(500).json({ error: 'An internal server error occurred.' });
  });

  return app;
}

export async function startServer() {
  validateSecurityConfiguration();
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');

  if (isProd && !fs.existsSync(distIndex)) {
    throw new Error(`FATAL: ${distIndex} is missing. Run "npm run build" before starting the production server.`);
  }

  // Load and validate database BEFORE binding HTTP port (refuses to start on corrupt store.json)
  loadDb();

  const app = createApp();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
        fallthrough: false,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        index: false,
      })
    );

    // SPA fallback: return 404 for missing file extensions, index.html for extensionless client routes
    app.get('*', (req: Request, res: Response) => {
      if (/\.[a-zA-Z0-9]{1,8}$/.test(req.path)) {
        res.status(404).send('Not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndex);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `CentricLabs SME Suite server running on http://localhost:${PORT} (mode=${isProd ? 'production' : 'development'}, demo=${process.env.SEED_DEMO === 'true'})`
    );
  });

  return server;
}

export const app = createApp();

if (process.env.VITEST !== 'true') {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
