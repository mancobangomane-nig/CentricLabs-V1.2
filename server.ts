import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import compression from 'compression';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearSessionCookie,
  createRateLimiter,
  decodeAndValidateBase64,
  encryptSensitiveValue,
  hashPassword,
  isEncryptionAtRestEnabled,
  isValidEmail,
  isValidISODate,
  parseBoundedNumber,
  parseCookies,
  sanitizeMultilineText,
  sanitizeText,
  scrubObject,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionToken,
  validatePasswordPolicy,
  validateSecurityConfiguration,
  validateUploadedFile,
  verifyDummyPassword,
  verifyPassword,
  verifySessionToken,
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
  deleteTenantWorkspace,
  deleteUserAccountById,
  findUserByEmail,
  findUserById,
  getIdempotentResponse,
  getTenantWorkspace,
  getUploadForTenant,
  listTenantUsers,
  listUploadsForTenant,
  loadDb,
  removeTeamMember,
  saveIdempotentResponse,
  saveUploadedFile,
  setTeamMemberActive,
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
  getPriceOverridePolicy,
  isSupplierTaxInvoiceEligible,
  isWorkspaceOnboardingReady,
  serializeWorkspaceForRole,
} from './server/permissions.ts';
import { mailer } from './server/mailer.ts';
import { generateDocumentPdfBuffer } from './server/pdf.ts';
import {
  calcDocumentTotals,
  getDocumentBalance,
  roundMoney,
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
  DocumentPayment,
  EmailMessage,
  Expense,
  ExpenseCategory,
  HRDocType,
  HRDocument,
  LeaveRequest,
  LeaveType,
  LineItem,
  PaymentMethod,
  Product,
  QuoteInvoice,
  StockMovement,
  SubscriptionPlanId,
  TimeEntry,
  UploadPurpose,
  UserRole,
} from './src/types/index.ts';

const PORT = Number(process.env.PORT) || 3000;
const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['Rent', 'Stock', 'Fuel', 'Data', 'Salaries', 'Marketing'];
const LEAVE_TYPES: readonly LeaveType[] = ['Annual', 'Sick', 'Family Responsibility'];
const PAYMENT_METHODS: readonly PaymentMethod[] = ['Cash', 'EFT', 'Card', 'SnapScan', 'Yoco', 'PayFast'];
const HR_DOC_TYPES: readonly HRDocType[] = ['ID Copy', 'Employment Contract', 'Payslip'];
const UPLOAD_PURPOSES: readonly UploadPurpose[] = ['hr-doc', 'receipt', 'product-photo', 'logo'];
const ROLES: readonly UserRole[] = ['owner', 'staff', 'accountant'];
const PLANS: readonly SubscriptionPlanId[] = ['starter', 'growth', 'pro'];

interface AuthenticatedRequest extends Request {
  auth?: {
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
    name: u.name,
    email: u.email,
    role: u.role,
    title: u.title,
    phone: u.phone,
    mustChangePassword: Boolean(u.mustChangePassword),
    emailVerified: u.emailVerified !== false,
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

function isAiStudioHost(req: Request): boolean {
  const xfHost = String(req.headers['x-forwarded-host'] || '').toLowerCase();
  const host = String(req.headers.host || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  return (
    /^ais-(?:dev|pre)-/.test(xfHost) ||
    xfHost.endsWith('.run.app') ||
    /^ais-(?:dev|pre)-/.test(host) ||
    host.endsWith('.run.app') ||
    /^https:\/\/ais-(?:dev|pre)-/.test(origin)
  );
}

function buildFrameAncestors(req: Request): string {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = ["'self'"];
  const raw = (process.env.FRAME_ANCESTORS || '').trim();
  const aiStudio = isAiStudioHost(req);
  if (raw && !(aiStudio && raw === "'self'")) {
    for (const item of raw.split(/[\s,]+/)) {
      const cleaned = item.trim();
      if (cleaned && cleaned !== '*' && !cleaned.includes('*.*.')) {
        parts.push(cleaned);
      }
    }
  } else if (!isProd || aiStudio) {
    parts.push('https://*.ai.studio', 'https://aistudio.google.com', 'https://*.google.com');
  }
  return Array.from(new Set(parts)).join(' ');
}

function formatSeqNumber(prefix: string | undefined, fallbackPrefix: string, num: number): string {
  const clean = (prefix || fallbackPrefix).replace(/[^A-Za-z0-9-]/g, '').toUpperCase() || fallbackPrefix;
  return `${clean}-${String(num).padStart(3, '0')}`;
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

  // Strict CSRF enforcement on mutating /api requests
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      return next();
    }
    const secFetchSite = req.headers['sec-fetch-site'];
    if (secFetchSite === 'cross-site') {
      res.status(403).json({ error: 'Forbidden: cross-site request rejected.' });
      return;
    }

    const allowed = getAllowedOrigins();
    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      const trimmedOrigin = originHeader.trim();
      if (
        allowed.has(trimmedOrigin) ||
        secFetchSite === 'same-origin' ||
        /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(trimmedOrigin)
      ) {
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

    req.auth = {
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

    // Sliding idle timeout refresh every 5 minutes
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - session.lastActivity >= 300) {
      const refreshed = signSessionToken(
        {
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
    res.json({
      demo: process.env.SEED_DEMO === 'true',
      mailConfigured: mailer.isConfigured(),
      policyVersion: POLICY_VERSION,
      encryptionAtRest: isEncryptionAtRestEnabled(),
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

  app.post('/api/auth/login', loginLimiter, async (req: Request, res: Response) => {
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

    const token = signSessionToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      name: user.name,
      title: user.title,
      tokenVersion: user.tokenVersion || 1,
    });
    setSessionCookie(req, res, token);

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
  });

  app.post('/api/auth/signup', signupTeamLimiter, async (req: Request, res: Response) => {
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

    const token = signSessionToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      name: user.name,
      title: user.title,
      tokenVersion: user.tokenVersion,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({ user: toAuthUser(user) });
  });

  app.post('/api/auth/verify-email', async (req: Request, res: Response) => {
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
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res: Response) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token) {
      const session = verifySessionToken(token);
      if (session) {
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

  app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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

    const freshToken = signSessionToken({
      userId: updated.id,
      tenantId: updated.tenantId,
      role: updated.role,
      email: updated.email,
      name: updated.name,
      title: updated.title,
      tokenVersion: updated.tokenVersion,
    });
    setSessionCookie(req, res, freshToken);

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
  });

  app.post('/api/auth/forgot-password', forgotPasswordLimiter, async (req: Request, res: Response) => {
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
  });

  app.post('/api/auth/reset-password', async (req: Request, res: Response) => {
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
  });

  // Workspace snapshot
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      res.status(404).json({ error: 'Tenant workspace not found.' });
      return;
    }
    res.json(serializeWorkspaceForRole(ws, req.auth!));
  });

  // Secure File Uploads (purpose-aware, quota-checked, magic-byte verified)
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

    const fileName = sanitizeText(req.body?.fileName, 140) || 'document';
    const mimeType = sanitizeText(req.body?.mimeType, 80).toLowerCase();
    const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';

    const buffer = decodeAndValidateBase64(dataBase64);
    if (!buffer) {
      res.status(400).json({ error: 'Invalid or oversized base64 payload (2 MB limit).' });
      return;
    }

    const check = validateUploadedFile(mimeType, buffer);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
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
      res.status(413).json({ error: saved.error });
      return;
    }

    res.status(201).json({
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
      vatNumber: vatNumber || undefined,
      notes,
      createdAt: getTodayISO(),
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      customers: [created, ...curr.customers],
    }));

    sendWithIdempotency(req, res, idemKey, 201, { customer: created, warnings });
  });

  app.put('/api/customers/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'customers', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.customers.find((c) => c.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Customer not found.' });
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
    const notes = req.body?.notes !== undefined ? sanitizeMultilineText(req.body.notes, 500) : existing.notes;

    if (!name) {
      res.status(400).json({ error: 'Customer contact name is required.' });
      return;
    }
    if (!rawPhone || !isValidSAPhone(rawPhone)) {
      res.status(400).json({ error: 'Please provide a valid South African phone number.' });
      return;
    }
    if (email && !isValidEmail(email)) {
      res.status(400).json({ error: 'Invalid customer email address.' });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      res.status(400).json({ error: 'SA VAT numbers must be 10 digits starting with 4.' });
      return;
    }

    const updated: Customer = {
      ...existing,
      name,
      company,
      phone: formatSAPhone(rawPhone),
      email,
      address: address || undefined,
      vatNumber: vatNumber || undefined,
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
    res.json({ customer: updated, warnings });
  });

  // Products & Stock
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
    updateTenantWorkspace(req.auth!.tenantId, (curr) => {
      let maxNum = 0;
      for (const p of curr.products) {
        const m = /^SKU-(\d+)$/i.exec(p.sku);
        if (m?.[1]) maxNum = Math.max(maxNum, Number(m[1]));
      }
      const nextNum = Math.max(curr.products.length + 1, maxNum + 1);
      const sku = sanitizeText(req.body?.sku, 40) || `SKU-${String(nextNum).padStart(4, '0')}`;

      createdProduct = {
        id: `prd-${crypto.randomUUID()}`,
        sku,
        barcode: rawBarcode,
        name,
        category,
        price: roundMoney(price),
        cost: roundMoney(cost),
        quantity: isService ? 99 : Math.round(quantity * 1000) / 1000,
        lowStockLevel: isService ? 0 : Math.round(lowStockLevel),
        isService,
        photoUrl,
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
              date: getTodayISO(),
              recordedBy: req.auth!.name,
            }
          : null;

      return {
        ...curr,
        products: [createdProduct, ...curr.products],
        stockMovements: initialMovement ? [initialMovement, ...curr.stockMovements] : curr.stockMovements,
      };
    });

    sendWithIdempotency(req, res, idemKey, 201, { product: createdProduct });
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

    if (rawDelta === null || rawDelta === 0 || !isOneOf(type, ['in', 'out', 'adjustment'] as const)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid stock adjustment payload.' });
      return;
    }

    const signedDelta = type === 'out' ? -Math.abs(rawDelta) : type === 'in' ? Math.abs(rawDelta) : rawDelta;
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const product = ws?.products.find((p) => p.id === productId);
    if (!product) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Product not found.' });
      return;
    }
    if (product.isService) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Service items do not track physical stock.' });
      return;
    }

    const nextQty = Math.round((product.quantity + signedDelta) * 1000) / 1000;
    if (nextQty < 0 && !allowBackorder) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Insufficient stock for "${product.name}". Available: ${product.quantity}, attempted change: ${signedDelta}.`,
      });
      return;
    }

    const movement: StockMovement = {
      id: `mov-${crypto.randomUUID()}`,
      productId: product.id,
      productName: product.name,
      type,
      quantityChange: signedDelta,
      reason,
      date: getTodayISO(),
      recordedBy: req.auth!.name,
    };

    let updatedProduct!: Product;
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      products: curr.products.map((p) => {
        if (p.id !== productId) return p;
        updatedProduct = { ...p, quantity: nextQty };
        return updatedProduct;
      }),
      stockMovements: [movement, ...curr.stockMovements],
    }));

    sendWithIdempotency(req, res, idemKey, 200, { ok: true, product: updatedProduct, movement });
  });

  // Helper to validate & resolve lines + permissions + stock check
  function resolveDocumentLines(
    ws: NonNullable<ReturnType<typeof getTenantWorkspace>>,
    rawItems: unknown,
    role: UserRole,
    docDiscountPct: number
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
        });
      } else {
        // Custom free-text line item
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
    allowBackorder: boolean
  ):
    | { ok: true; nextProducts: Product[]; movements: StockMovement[] }
    | { ok: false; status: number; error: string } {
    const neededByProduct = new Map<string, number>();
    for (const li of items) {
      if (!li.productId) continue;
      neededByProduct.set(li.productId, (neededByProduct.get(li.productId) || 0) + li.quantity);
    }

    const shortItems: string[] = [];
    for (const [productId, neededQty] of neededByProduct.entries()) {
      const prod = ws.products.find((p) => p.id === productId);
      if (!prod || prod.isService) continue;
      if (prod.quantity < neededQty) {
        shortItems.push(`${prod.name} (need ${neededQty}, available ${prod.quantity})`);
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
    const nextProducts = ws.products.map((prod) => {
      const needed = neededByProduct.get(prod.id);
      if (!needed || prod.isService) return prod;
      const newQty = Math.round((prod.quantity - needed) * 1000) / 1000;
      movements.push({
        id: `mov-${crypto.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: 'out',
        quantityChange: -needed,
        reason: `Invoiced Sale (${docNumber})`,
        date: today,
        recordedBy: actorName,
      });
      return { ...prod, quantity: newQty };
    });

    return { ok: true, nextProducts, movements };
  }

  function validateSarsCompliance(
    ws: NonNullable<ReturnType<typeof getTenantWorkspace>>,
    params: {
      type: 'quote' | 'invoice';
      status: 'Draft' | 'Sent';
      vatEnabled: boolean;
      items: LineItem[];
      discountPercent: number;
      customer: Customer;
    }
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (params.vatEnabled && !isSupplierTaxInvoiceEligible(ws.settings, true)) {
      return {
        ok: false,
        status: 400,
        error: 'VAT cannot be charged until a valid 10-digit SA VAT number (starting with 4) is saved in Settings.',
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

      if (params.vatEnabled) {
        const totals = calcDocumentTotals({
          items: params.items,
          vatEnabled: true,
          discountPercent: params.discountPercent,
        });
        if (totals.total >= 5000) {
          if (!params.customer.address || !params.customer.vatNumber || !isValidSAVatNumber(params.customer.vatNumber)) {
            return {
              ok: false,
              status: 400,
              error:
                'SARS requires recipient physical address and valid 10-digit VAT number on Tax Invoices of R 5 000 or more.',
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
    const dueDate = req.body?.dueDate;
    const discountPercent =
      req.body?.discountPercent !== undefined ? parseBoundedNumber(req.body.discountPercent, 0, 100) : 0;
    const vatEnabled = Boolean(req.body?.vatEnabled);
    const notes = sanitizeMultilineText(req.body?.notes, 1000);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');

    if (!isValidISODate(issueDate) || !isValidISODate(dueDate)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Issue date and due date must be valid calendar dates.' });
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

    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Workspace not found.' });
      return;
    }

    const customer = ws.customers.find((c) => c.id === customerId);
    if (!customer) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Selected customer does not exist.' });
      return;
    }

    const lineRes = resolveDocumentLines(ws, req.body?.items, req.auth!.role, discountPercent);
    if (!lineRes.ok) {
      sendWithIdempotency(req, res, idemKey, lineRes.status, { error: lineRes.error });
      return;
    }

    const sarsCheck = validateSarsCompliance(ws, {
      type: docType,
      status: requestedStatus,
      vatEnabled,
      items: lineRes.items,
      discountPercent,
      customer,
    });
    if (!sarsCheck.ok) {
      sendWithIdempotency(req, res, idemKey, sarsCheck.status, { error: sarsCheck.error });
      return;
    }

    const nextSeqNum =
      docType === 'invoice'
        ? Math.max(ws.settings.nextInvoiceNumber || ws.documents.filter((d) => d.type === 'invoice').length + 1, 1)
        : Math.max(ws.settings.nextQuoteNumber || ws.documents.filter((d) => d.type === 'quote').length + 1, 1);
    const number =
      docType === 'invoice'
        ? formatSeqNumber(ws.settings.invoicePrefix, 'INV', nextSeqNum)
        : formatSeqNumber(ws.settings.quotePrefix, 'QUO', nextSeqNum);

    let nextProducts = ws.products;
    let newMovements: StockMovement[] = [];
    if (docType === 'invoice' && requestedStatus === 'Sent') {
      const stockRes = validateStockAndDeduct(ws, lineRes.items, number, req.auth!.name, allowBackorder);
      if (!stockRes.ok) {
        sendWithIdempotency(req, res, idemKey, stockRes.status, { error: stockRes.error });
        return;
      }
      nextProducts = stockRes.nextProducts;
      newMovements = stockRes.movements;
    }

    const newDoc: QuoteInvoice = {
      id: `doc-${crypto.randomUUID()}`,
      type: docType,
      number,
      customerId: customer.id,
      customerName: customer.name,
      customerCompany: customer.company,
      customerPhone: customer.phone,
      customerAddress: customer.address,
      customerVatNumber: customer.vatNumber,
      issueDate,
      dueDate,
      items: lineRes.items,
      vatEnabled,
      discountPercent: roundMoney(discountPercent),
      status: requestedStatus,
      payments: [],
      notes: notes || undefined,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: [newDoc, ...curr.documents],
      products: nextProducts,
      stockMovements: [...newMovements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextInvoiceNumber: docType === 'invoice' ? nextSeqNum + 1 : curr.settings.nextInvoiceNumber,
        nextQuoteNumber: docType === 'quote' ? nextSeqNum + 1 : curr.settings.nextQuoteNumber,
      },
    }));

    if (lineRes.priceOverrides.length > 0) {
      appendAuditLog(req.auth!.tenantId, {
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorName: req.auth!.name,
        action: 'document.price_override',
        entityType: 'document',
        entityId: newDoc.id,
        details: `${newDoc.number}: ${lineRes.priceOverrides.join('; ')}`,
        ip: getClientIp(req),
      });
    }

    const derived: QuoteInvoice = { ...newDoc, status: deriveDocumentStatus(newDoc, getTodayISO()) };
    sendWithIdempotency(req, res, idemKey, 201, { document: derived });
  });

  app.patch('/api/documents/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const doc = ws?.documents.find((d) => d.id === id);
    if (!ws || !doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.status !== 'Draft') {
      res.status(409).json({ error: 'Only Draft documents can be edited. Void or issue a Credit Note for sent invoices.' });
      return;
    }

    const customerId = req.body?.customerId ? sanitizeText(req.body.customerId, 80) : doc.customerId;
    const customer = ws.customers.find((c) => c.id === customerId);
    if (!customer) {
      res.status(404).json({ error: 'Selected customer does not exist.' });
      return;
    }

    const issueDate = req.body?.issueDate ?? doc.issueDate;
    const dueDate = req.body?.dueDate ?? doc.dueDate;
    const discountPercent =
      req.body?.discountPercent !== undefined
        ? parseBoundedNumber(req.body.discountPercent, 0, 100)
        : doc.discountPercent;
    const vatEnabled = req.body?.vatEnabled !== undefined ? Boolean(req.body.vatEnabled) : doc.vatEnabled;
    const notes = req.body?.notes !== undefined ? sanitizeMultilineText(req.body.notes, 1000) : doc.notes || '';

    if (!isValidISODate(issueDate) || !isValidISODate(dueDate) || dueDate < issueDate || discountPercent === null) {
      res.status(400).json({ error: 'Valid dates and discount percentage are required.' });
      return;
    }

    const lineRes = resolveDocumentLines(ws, req.body?.items ?? doc.items, req.auth!.role, discountPercent);
    if (!lineRes.ok) {
      res.status(lineRes.status).json({ error: lineRes.error });
      return;
    }

    const sarsCheck = validateSarsCompliance(ws, {
      type: doc.type === 'quote' ? 'quote' : 'invoice',
      status: 'Draft',
      vatEnabled,
      items: lineRes.items,
      discountPercent,
      customer,
    });
    if (!sarsCheck.ok) {
      res.status(sarsCheck.status).json({ error: sarsCheck.error });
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
      issueDate,
      dueDate,
      items: lineRes.items,
      vatEnabled,
      discountPercent: roundMoney(discountPercent),
      notes: notes || undefined,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === id ? updatedDoc : d)),
    }));

    res.json({ document: { ...updatedDoc, status: deriveDocumentStatus(updatedDoc, getTodayISO()) } });
  });

  app.post('/api/documents/:id/send', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'documents', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth!.role, 'backorder', 'create');
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const doc = ws?.documents.find((d) => d.id === id);
    if (!ws || !doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.status !== 'Draft') {
      res.status(409).json({ error: `Document ${doc.number} is already ${doc.status}.` });
      return;
    }

    const customer = ws.customers.find((c) => c.id === doc.customerId) || {
      id: doc.customerId,
      name: doc.customerName,
      company: doc.customerCompany,
      phone: doc.customerPhone,
      email: '',
      address: doc.customerAddress,
      vatNumber: doc.customerVatNumber,
      notes: '',
      createdAt: doc.issueDate,
    };

    const sarsCheck = validateSarsCompliance(ws, {
      type: doc.type === 'quote' ? 'quote' : 'invoice',
      status: 'Sent',
      vatEnabled: doc.vatEnabled,
      items: doc.items,
      discountPercent: doc.discountPercent,
      customer,
    });
    if (!sarsCheck.ok) {
      res.status(sarsCheck.status).json({ error: sarsCheck.error });
      return;
    }

    let nextProducts = ws.products;
    let newMovements: StockMovement[] = [];
    if (doc.type === 'invoice') {
      const stockRes = validateStockAndDeduct(ws, doc.items, doc.number, req.auth!.name, allowBackorder);
      if (!stockRes.ok) {
        res.status(stockRes.status).json({ error: stockRes.error });
        return;
      }
      nextProducts = stockRes.nextProducts;
      newMovements = stockRes.movements;
    }

    const updatedDoc: QuoteInvoice = { ...doc, status: 'Sent' };
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === id ? updatedDoc : d)),
      products: nextProducts,
      stockMovements: [...newMovements, ...curr.stockMovements],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.sent',
      entityType: 'document',
      entityId: doc.id,
      details: doc.number,
      ip: getClientIp(req),
    });

    res.json({ document: { ...updatedDoc, status: deriveDocumentStatus(updatedDoc, getTodayISO()) } });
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

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const quote = ws?.documents.find((d) => d.id === quoteId && d.type === 'quote');
    if (!ws || !quote) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Quote not found.' });
      return;
    }

    const derivedQuoteStatus = deriveDocumentStatus(quote, getTodayISO());
    if (derivedQuoteStatus === 'Draft') {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: 'Draft quotes must be sent before they can be converted into an invoice.',
      });
      return;
    }
    if (derivedQuoteStatus === 'Converted') {
      sendWithIdempotency(req, res, idemKey, 409, { error: 'This quote has already been converted.' });
      return;
    }
    if (derivedQuoteStatus === 'Voided') {
      sendWithIdempotency(req, res, idemKey, 409, { error: 'Voided quotes cannot be converted.' });
      return;
    }
    if (derivedQuoteStatus === 'Expired' && !confirmExpired) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: 'This quote has expired. Confirm conversion explicitly to issue an invoice.',
        requiresExpiredConfirm: true,
      });
      return;
    }

    const customer = ws.customers.find((c) => c.id === quote.customerId) || {
      id: quote.customerId,
      name: quote.customerName,
      company: quote.customerCompany,
      phone: quote.customerPhone,
      email: '',
      address: quote.customerAddress,
      vatNumber: quote.customerVatNumber,
      notes: '',
      createdAt: quote.issueDate,
    };

    const sarsCheck = validateSarsCompliance(ws, {
      type: 'invoice',
      status: 'Sent',
      vatEnabled: quote.vatEnabled,
      items: quote.items,
      discountPercent: quote.discountPercent,
      customer,
    });
    if (!sarsCheck.ok) {
      sendWithIdempotency(req, res, idemKey, sarsCheck.status, { error: sarsCheck.error });
      return;
    }

    const nextSeqNum = Math.max(
      ws.settings.nextInvoiceNumber || ws.documents.filter((d) => d.type === 'invoice').length + 1,
      1
    );
    const invNumber = formatSeqNumber(ws.settings.invoicePrefix, 'INV', nextSeqNum);
    const stockRes = validateStockAndDeduct(ws, quote.items, invNumber, req.auth!.name, allowBackorder);
    if (!stockRes.ok) {
      sendWithIdempotency(req, res, idemKey, stockRes.status, { error: stockRes.error });
      return;
    }

    const today = getTodayISO();
    const newInvoice: QuoteInvoice = {
      ...quote,
      id: `doc-${crypto.randomUUID()}`,
      type: 'invoice',
      number: invNumber,
      issueDate: today,
      dueDate: addDaysToISO(today, 14),
      status: 'Sent',
      payments: [],
      convertedFromQuoteId: quote.id,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: [newInvoice, ...curr.documents.map((d) => (d.id === quoteId ? { ...d, status: 'Converted' as const } : d))],
      products: stockRes.nextProducts,
      stockMovements: [...stockRes.movements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextInvoiceNumber: nextSeqNum + 1,
      },
    }));

    sendWithIdempotency(req, res, idemKey, 201, { invoice: newInvoice });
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
    if (!isOneOf(method, PAYMENT_METHODS)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Invalid payment method.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const doc = ws?.documents.find((d) => d.id === docId && d.type === 'invoice');
    if (!ws || !doc) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Invoice not found.' });
      return;
    }

    const currentStatus = deriveDocumentStatus(doc, getTodayISO());
    if (!['Sent', 'Overdue', 'Partially Paid'].includes(currentStatus)) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Payments cannot be recorded on an invoice with status "${currentStatus}".`,
      });
      return;
    }

    const balance = getDocumentBalance(doc);
    if (balance.balanceDue <= 0) {
      sendWithIdempotency(req, res, idemKey, 409, { error: 'Invoice is already settled in full.' });
      return;
    }

    const requestedAmount =
      req.body?.amount !== undefined ? parseBoundedNumber(req.body.amount, 0.01, balance.balanceDue) : balance.balanceDue;
    if (requestedAmount === null) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `Payment amount must be between R 0.01 and the outstanding balance of R ${balance.balanceDue.toFixed(2)}.`,
      });
      return;
    }

    const paymentAmount = roundMoney(requestedAmount);
    const payment: DocumentPayment = {
      id: `pay-${crypto.randomUUID()}`,
      amount: paymentAmount,
      method,
      date: getTodayISO(),
      reference: reference || doc.number,
      recordedBy: req.auth!.name,
    };

    const nextPayments = [...(doc.payments || []), payment];
    const updatedCandidate: QuoteInvoice = {
      ...doc,
      payments: nextPayments,
      paymentMethod: method,
    };
    const newBalance = getDocumentBalance(updatedCandidate);
    const fullyPaid = newBalance.balanceCents <= 0;
    const nextStatus = fullyPaid ? ('Paid' as const) : ('Partially Paid' as const);
    const finalDoc: QuoteInvoice = {
      ...updatedCandidate,
      status: nextStatus,
      paidAt: fullyPaid ? getTodayISO() : undefined,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === docId ? finalDoc : d)),
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'payment.recorded',
      entityType: 'document',
      entityId: doc.id,
      details: `${doc.number}: R ${paymentAmount.toFixed(2)} via ${method} (${nextStatus})`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: finalDoc, payment });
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
    if (!reason || reason.length < 3) {
      sendWithIdempotency(req, res, idemKey, 400, { error: 'Please provide a reason for voiding this document.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const doc = ws?.documents.find((d) => d.id === docId);
    if (!ws || !doc) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Document not found.' });
      return;
    }
    if (doc.status === 'Voided') {
      sendWithIdempotency(req, res, idemKey, 409, { error: 'Document is already voided.' });
      return;
    }

    const wasStockDeducted = doc.type === 'invoice' && doc.status !== 'Draft';
    const qtyByProduct = new Map<string, number>();
    if (wasStockDeducted) {
      for (const li of doc.items) {
        if (li.productId) qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.quantity);
      }
    }

    const today = getTodayISO();
    const restockMovements: StockMovement[] = [];
    const nextProducts = ws.products.map((prod) => {
      const restore = qtyByProduct.get(prod.id);
      if (!restore || prod.isService) return prod;
      restockMovements.push({
        id: `mov-${crypto.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: 'in',
        quantityChange: restore,
        reason: `Voided Invoice (${doc.number})`,
        date: today,
        recordedBy: req.auth!.name,
      });
      return { ...prod, quantity: Math.round((prod.quantity + restore) * 1000) / 1000 };
    });

    const voidedDoc: QuoteInvoice = {
      ...doc,
      status: 'Voided',
      voidReason: reason,
      voidedAt: today,
      voidedBy: req.auth!.name,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => (d.id === docId ? voidedDoc : d)),
      products: nextProducts,
      stockMovements: [...restockMovements, ...curr.stockMovements],
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.voided',
      entityType: 'document',
      entityId: doc.id,
      details: `${doc.number}: ${reason}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: voidedDoc });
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

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const invoice = ws?.documents.find((d) => d.id === docId && d.type === 'invoice');
    if (!ws || !invoice) {
      sendWithIdempotency(req, res, idemKey, 404, { error: 'Invoice not found.' });
      return;
    }
    if (invoice.status === 'Draft' || invoice.status === 'Voided') {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: 'Credit notes can only be issued against active Sent, Partially Paid, or Paid invoices.',
      });
      return;
    }

    const nextSeqNum = Math.max(
      ws.settings.nextCreditNoteNumber || ws.documents.filter((d) => d.type === 'credit_note').length + 1,
      1
    );
    const cnNumber = formatSeqNumber(ws.settings.creditNotePrefix, 'CN', nextSeqNum);
    const today = getTodayISO();

    const qtyByProduct = new Map<string, number>();
    if (restockItems) {
      for (const li of invoice.items) {
        if (li.productId) qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.quantity);
      }
    }
    const movements: StockMovement[] = [];
    const nextProducts = ws.products.map((prod) => {
      const restore = qtyByProduct.get(prod.id);
      if (!restore || prod.isService) return prod;
      movements.push({
        id: `mov-${crypto.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: 'in',
        quantityChange: restore,
        reason: `Credit Note (${cnNumber} for ${invoice.number})`,
        date: today,
        recordedBy: req.auth!.name,
      });
      return { ...prod, quantity: Math.round((prod.quantity + restore) * 1000) / 1000 };
    });

    const creditNote: QuoteInvoice = {
      id: `doc-${crypto.randomUUID()}`,
      type: 'credit_note',
      number: cnNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      customerCompany: invoice.customerCompany,
      customerPhone: invoice.customerPhone,
      customerAddress: invoice.customerAddress,
      customerVatNumber: invoice.customerVatNumber,
      issueDate: today,
      dueDate: today,
      items: invoice.items.map((i) => ({ ...i, id: `li-${crypto.randomUUID()}` })),
      vatEnabled: invoice.vatEnabled,
      discountPercent: invoice.discountPercent,
      status: 'Sent',
      notes: `Credit note for ${invoice.number}: ${reason}`,
      creditForDocumentId: invoice.id,
      creditForNumber: invoice.number,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      documents: [creditNote, ...curr.documents],
      products: nextProducts,
      stockMovements: [...movements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextCreditNoteNumber: nextSeqNum + 1,
      },
    }));

    appendAuditLog(req.auth!.tenantId, {
      actorUserId: req.auth!.userId,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
      action: 'document.credit_note_issued',
      entityType: 'document',
      entityId: creditNote.id,
      details: `${cnNumber} for ${invoice.number}: ${reason}`,
      ip: getClientIp(req),
    });

    sendWithIdempotency(req, res, idemKey, 201, { creditNote });
  });

  app.get('/api/documents/:id/pdf', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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

    const doc: QuoteInvoice = { ...rawDoc, status: deriveDocumentStatus(rawDoc, getTodayISO()) };
    const safeSettings = serializeWorkspaceForRole(ws, req.auth!).settings;
    const pdfBuf = await generateDocumentPdfBuffer(doc, safeSettings);
    const safeName = `${doc.number.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(pdfBuf);
  });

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
    const paid = Boolean(req.body?.paid);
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
      vatAmount: rawVat > 0 ? roundMoney(rawVat) : 0,
      paid,
      receiptName,
      receiptDataUrl,
    };

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      expenses: [expense, ...curr.expenses],
    }));

    sendWithIdempotency(req, res, idemKey, 201, { expense });
  });

  app.patch('/api/expenses/:id/toggle-paid', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'expenses', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth!.tenantId);
    const existing = ws?.expenses.find((e) => e.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }

    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      expenses: curr.expenses.map((e) => (e.id === id ? { ...e, paid: !e.paid } : e)),
    }));
    res.json({ ok: true, paid: !existing.paid });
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

    sendWithIdempotency(req, res, idemKey, 201, { leaveRequest: request });
  });

  app.post('/api/leave/:id/decide', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'leave_decide', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can approve or decline leave requests.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const decision = req.body?.decision;
    if (!isOneOf(decision, ['Approved', 'Declined'] as const)) {
      res.status(400).json({ error: 'Invalid decision.' });
      return;
    }

    const ws = getTenantWorkspace(req.auth!.tenantId);
    const target = ws?.leaveRequests.find((r) => r.id === id);
    if (!ws || !target) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (target.status !== 'Pending') {
      res.status(409).json({ error: `Leave request has already been ${target.status.toLowerCase()}.` });
      return;
    }

    if (decision === 'Approved' && target.type === 'Annual') {
      const member = ws.staff.find((s) => s.id === target.staffId);
      if (!member || member.leaveBalance < target.days) {
        res.status(400).json({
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

    res.json({ ok: true });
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

    sendWithIdempotency(req, res, idemKey, 201, { hrDoc });
  });

  app.post('/api/hr/reminders/:id/toggle', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'hr', 'update')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    updateTenantWorkspace(req.auth!.tenantId, (curr) => ({
      ...curr,
      hrReminders: curr.hrReminders.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)),
    }));
    res.json({ ok: true });
  });

  // Email Centre (real sending when MAIL_PROVIDER configured, honest manual logging when unconfigured)
  app.post('/api/email', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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
        const safeSettings = serializeWorkspaceForRole(ws, req.auth!).settings;
        const pdfBuf = await generateDocumentPdfBuffer(
          { ...targetDoc, status: deriveDocumentStatus(targetDoc, getTodayISO()) },
          safeSettings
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

    if (status === 'failed') {
      sendWithIdempotency(req, res, idemKey, 502, {
        error: `Email delivery failed: ${providerError || 'provider error'}`,
        message: emailMsg,
      });
      return;
    }

    sendWithIdempotency(req, res, idemKey, 201, { message: emailMsg });
  });

  // Business Settings & Team Access
  app.put('/api/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'settings', 'update')) {
      res.status(403).json({ error: 'Only workspace owners can modify business settings.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    if (!ws) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    const nextVatNumber =
      req.body?.vatNumber !== undefined
        ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, '')
        : ws.settings.vatNumber;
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
      res.status(400).json({ error: 'SA VAT number must be 10 digits starting with 4 (e.g. 4190284751).' });
      return;
    }
    if (nextVatDefault && !isValidSAVatNumber(nextVatNumber)) {
      res.status(400).json({ error: 'Enter a valid 10-digit SA VAT number before enabling VAT by default.' });
      return;
    }
    if (nextRegNumber && !isValidSARegNumber(nextRegNumber)) {
      res.status(400).json({ error: 'Company registration number must follow YYYY/NNNNNN/NN (e.g. 2021/482910/07).' });
      return;
    }
    if (nextPhone && !isValidSAPhone(nextPhone)) {
      res.status(400).json({ error: 'Please enter a valid South African phone number.' });
      return;
    }
    if (nextEmail && !isValidEmail(nextEmail)) {
      res.status(400).json({ error: 'Invalid business email address.' });
      return;
    }
    if (nextBranchCode && !isValidBranchCode(nextBranchCode)) {
      res.status(400).json({ error: 'SA bank branch code must be 6 digits.' });
      return;
    }
    if (nextAccountNumberPlain !== undefined && nextAccountNumberPlain && !isValidBankAccountNumber(nextAccountNumberPlain)) {
      res.status(400).json({ error: 'Bank account number must be 6 to 16 digits.' });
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
    if (nextInvCounter === null || nextQuoCounter === null) {
      res.status(400).json({ error: 'Document sequence counters can only stay equal or move forward.' });
      return;
    }

    let nextLogoUrl = ws.settings.logoUrl;
    if (req.body?.logoUrl === '') {
      nextLogoUrl = undefined;
    } else if (typeof req.body?.logoUrl === 'string' && req.body.logoUrl.trim()) {
      const validated = validateUploadReference(req.body.logoUrl, req.auth!.tenantId, 'logo');
      if (!validated) {
        res.status(400).json({ error: 'Invalid logo reference. Upload a logo image first.' });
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
      nextInvoiceNumber: Math.floor(nextInvCounter),
      nextQuoteNumber: Math.floor(nextQuoCounter),
      allowBackorder:
        typeof req.body?.allowBackorder === 'boolean' ? req.body.allowBackorder : Boolean(ws.settings.allowBackorder),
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

    res.json({ settings: serializeWorkspaceForRole({ ...ws, settings: updatedSettings }, req.auth!).settings });
  });

  app.post('/api/team', requireAuth, signupTeamLimiter, async (req: AuthenticatedRequest, res: Response) => {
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
  });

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

  app.post('/api/team/:id/reset-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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

  // Audit Log (Owner-only read)
  app.get('/api/audit-logs', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!canPerform(req.auth!.role, 'audit', 'read')) {
      res.status(403).json({ error: 'Only workspace owners can view the audit log.' });
      return;
    }
    const ws = getTenantWorkspace(req.auth!.tenantId);
    res.json({ auditLog: ws?.auditLog || [] });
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

  app.post('/api/privacy/deletion-request', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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
    res.status(201).json({ ok: true, executed: false, request: rec });
  });

  // Structured JSON 404 for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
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
