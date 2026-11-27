// server.ts
import "dotenv/config";
import express from "express";
import compression from "compression";
import crypto3 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";

// server/security.ts
import crypto from "node:crypto";
import { promisify } from "node:util";

// shared/validators.ts
var COMMON_PASSWORDS = /* @__PURE__ */ new Set([
  "password",
  "password1",
  "password123",
  "password1234",
  "123456",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty",
  "qwerty123",
  "admin123",
  "admin1234",
  "welcome1",
  "welcome123",
  "letmein123",
  "centriclabs",
  "southafrica",
  "johannesburg",
  "pretoria123",
  "iloveyou123",
  "abc123456",
  "changeme1",
  "changeme123"
]);
var PASSWORD_MIN_LENGTH = 10;
var PASSWORD_MAX_LENGTH = 128;
function validatePasswordPolicy(password) {
  if (typeof password !== "string") {
    return { ok: false, error: "Password is required." };
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.` };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, error: `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.` };
  }
  if (!password.trim()) {
    return { ok: false, error: "Password cannot consist only of spaces." };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase().trim())) {
    return { ok: false, error: "That password is too common. Please choose a stronger, unique password." };
  }
  return { ok: true };
}
function sanitizeText(input, maxLength = 500) {
  if (typeof input !== "string") return "";
  return input.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}
function sanitizeMultilineText(input, maxLength = 4e3) {
  if (typeof input !== "string") return "";
  return input.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").trim().slice(0, maxLength);
}
function isValidEmail(email) {
  if (typeof email !== "string") return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}
function parseBoundedNumber(val, min, max) {
  let num;
  if (typeof val === "number") {
    num = val;
  } else if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed || !/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
    num = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}
function isOneOf(val, allowed) {
  return typeof val === "string" && allowed.includes(val);
}
function isValidSAVatNumber(val) {
  if (typeof val !== "string") return false;
  const cleaned = val.replace(/\s+/g, "");
  return /^4\d{9}$/.test(cleaned);
}
function isValidSARegNumber(val) {
  if (typeof val !== "string") return false;
  const cleaned = val.trim();
  return /^\d{4}\/\d{6}\/\d{2}$/.test(cleaned);
}
function isValidSAPhone(val) {
  if (typeof val !== "string") return false;
  const digits = val.replace(/\D/g, "");
  if (digits.startsWith("27")) return digits.length === 11;
  if (digits.startsWith("0")) return digits.length === 10;
  return digits.length >= 8 && digits.length <= 15;
}
function isValidBranchCode(val) {
  if (typeof val !== "string") return false;
  return /^\d{6}$/.test(val.replace(/\s+/g, ""));
}
function isValidBankAccountNumber(val) {
  if (typeof val !== "string") return false;
  return /^\d{6,16}$/.test(val.replace(/\s+/g, ""));
}
function isValidEAN13(val) {
  if (typeof val !== "string") return false;
  const cleaned = val.trim();
  if (!/^\d{13}$/.test(cleaned)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(cleaned[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - sum % 10) % 10;
  return check === Number(cleaned[12]);
}
function formatSAPhone(input) {
  const digits = input.replace(/\D/g, "");
  if (digits.startsWith("27") && digits.length === 11) {
    return `+27 ${digits.slice(2, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  if (digits.startsWith("0") && digits.length === 10) {
    return `+27 ${digits.slice(1, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  return sanitizeText(input, 32);
}

// src/data/saHolidays.ts
var SA_PUBLIC_HOLIDAYS = {
  // 2026
  "2026-01-01": "New Year's Day",
  "2026-03-21": "Human Rights Day",
  "2026-04-03": "Good Friday",
  "2026-04-06": "Family Day",
  "2026-04-27": "Freedom Day",
  "2026-05-01": "Workers' Day",
  "2026-06-16": "Youth Day",
  "2026-08-09": "National Women's Day",
  "2026-08-10": "National Women's Day (Observed)",
  "2026-09-24": "Heritage Day",
  "2026-12-16": "Day of Reconciliation",
  "2026-12-25": "Christmas Day",
  "2026-12-26": "Day of Goodwill",
  // 2027
  "2027-01-01": "New Year's Day",
  "2027-03-21": "Human Rights Day",
  "2027-03-22": "Human Rights Day (Observed)",
  "2027-03-26": "Good Friday",
  "2027-03-29": "Family Day",
  "2027-04-27": "Freedom Day",
  "2027-05-01": "Workers' Day",
  "2027-06-16": "Youth Day",
  "2027-08-09": "National Women's Day",
  "2027-09-24": "Heritage Day",
  "2027-12-16": "Day of Reconciliation",
  "2027-12-25": "Christmas Day",
  "2027-12-26": "Day of Goodwill",
  "2027-12-27": "Day of Goodwill (Observed)"
};

// shared/dates.ts
var SAST_TIMEZONE = "Africa/Johannesburg";
var SAST_PARTS_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: SAST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false
});
var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function getSASTParts(date = /* @__PURE__ */ new Date()) {
  const parts = SAST_PARTS_FMT.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hourNum = Number(map.hour || "0") % 24;
  return {
    year: map.year || "1970",
    month: map.month || "01",
    day: map.day || "01",
    hour: String(hourNum).padStart(2, "0"),
    minute: map.minute || "00",
    second: map.second || "00"
  };
}
function getTodayISO(date = /* @__PURE__ */ new Date()) {
  const p = getSASTParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}
function nowSASTTime(date = /* @__PURE__ */ new Date()) {
  const p = getSASTParts(date);
  return `${p.hour}:${p.minute}`;
}
function nowSASTTimestamp(date = /* @__PURE__ */ new Date()) {
  const p = getSASTParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function offsetDateISO(daysOffset, baseDate = /* @__PURE__ */ new Date()) {
  const today = getTodayISO(baseDate);
  return addDaysToISO(today, daysOffset);
}
function addDaysToISO(iso, daysOffset) {
  const parts = iso.split("-").map(Number);
  const y = parts[0] || 1970;
  const m = parts[1] || 1;
  const d = parts[2] || 1;
  const utc = new Date(Date.UTC(y, m - 1, d + daysOffset));
  return utc.toISOString().slice(0, 10);
}
function isValidCalendarISODate(val) {
  if (typeof val !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}
function formatDisplayDate(iso) {
  if (!iso || !isValidCalendarISODate(iso)) return iso || "\u2014";
  const [yStr, mStr, dStr] = iso.split("-");
  const mIdx = Number(mStr) - 1;
  const monthLabel = MONTH_NAMES[mIdx] || mStr;
  return `${dStr} ${monthLabel} ${yStr}`;
}
function isSAWeekendOrHoliday(iso) {
  if (!isValidCalendarISODate(iso)) return { skip: false };
  const [y, m, d] = iso.split("-").map(Number);
  const dayOfWeek = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)).getUTCDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return { skip: true };
  }
  const holidayName = SA_PUBLIC_HOLIDAYS[iso];
  if (holidayName) {
    return { skip: true, holidayName };
  }
  return { skip: false };
}
function countSAWorkingDays(startISO, endISO) {
  if (!isValidCalendarISODate(startISO) || !isValidCalendarISODate(endISO)) return 0;
  if (endISO < startISO) return 0;
  let count = 0;
  let cursor = startISO;
  for (let guard = 0; guard < 400; guard++) {
    if (!isSAWeekendOrHoliday(cursor).skip) {
      count += 1;
    }
    if (cursor === endISO) break;
    cursor = addDaysToISO(cursor, 1);
  }
  return count;
}
function getSAWeekStartISO(date = /* @__PURE__ */ new Date()) {
  const today = getTodayISO(date);
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)).getUTCDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  return addDaysToISO(today, mondayOffset);
}

// server/security.ts
var scryptAsync = promisify(crypto.scrypt);
var devFallbackSecret = "";
function validateSecurityConfiguration() {
  const isProd = process.env.NODE_ENV === "production";
  const envSecret = (process.env.SESSION_SECRET || "").trim();
  if (isProd) {
    if (envSecret.length < 32) {
      throw new Error(
        "FATAL: SESSION_SECRET must be set to at least 32 characters when NODE_ENV=production."
      );
    }
  }
}
function getSessionSecret() {
  const envSecret = (process.env.SESSION_SECRET || "").trim();
  if (envSecret.length >= 32) {
    return envSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET missing in production.");
  }
  if (!devFallbackSecret) {
    devFallbackSecret = crypto.randomBytes(32).toString("hex");
  }
  return devFallbackSecret;
}
function getEncryptionKey() {
  const raw = (process.env.DATA_ENCRYPTION_KEY || "").trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  try {
    const buf = Buffer.from(raw, "base64");
    if (buf.length === 32) return buf;
  } catch {
  }
  return null;
}
function isEncryptionAtRestEnabled() {
  return getEncryptionKey() !== null;
}
function encryptSensitiveValue(plain) {
  if (!plain) return "";
  const key = getEncryptionKey();
  if (!key) return plain;
  if (plain.startsWith("enc:v1:")) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}
function decryptSensitiveValue(value) {
  if (!value) return "";
  if (!value.startsWith("enc:v1:")) return value;
  const key = getEncryptionKey();
  if (!key) return "";
  const parts = value.split(":");
  if (parts.length !== 5) return "";
  try {
    const iv = Buffer.from(parts[2], "base64url");
    const tag = Buffer.from(parts[3], "base64url");
    const data = Buffer.from(parts[4], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}
function encryptBufferIfEnabled(buffer) {
  const key = getEncryptionKey();
  if (!key) return { data: buffer, encrypted: false };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    data: Buffer.concat([Buffer.from("CLENC1", "ascii"), iv, tag, encrypted]),
    encrypted: true
  };
}
function decryptBufferIfNeeded(buffer, encrypted) {
  if (!encrypted) return buffer;
  const key = getEncryptionKey();
  if (!key) {
    throw new Error("Encrypted file cannot be read because DATA_ENCRYPTION_KEY is not configured.");
  }
  const magic = buffer.subarray(0, 6).toString("ascii");
  if (magic !== "CLENC1" || buffer.length < 35) {
    throw new Error("Invalid encrypted file payload.");
  }
  const iv = buffer.subarray(6, 18);
  const tag = buffer.subarray(18, 34);
  const payload = buffer.subarray(34);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]);
}
var SESSION_COOKIE_NAME = "cl_session";
var SESSION_ABSOLUTE_TTL_SECONDS = 60 * 60 * 8;
var SESSION_IDLE_TTL_SECONDS = 60 * 60 * 2;
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString("hex")}`;
}
function hashPasswordSync(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
var DUMMY_SALT = crypto.randomBytes(16).toString("hex");
var DUMMY_HASH = crypto.scryptSync("dummy-timing-equalisation-secret", DUMMY_SALT, 64).toString("hex");
async function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = await scryptAsync(password, salt, 64);
    const expected = Buffer.from(hashHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
async function verifyDummyPassword(password) {
  await verifyPassword(password || "x", `${DUMMY_SALT}:${DUMMY_HASH}`);
}
function hashOneTimeToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}
function base64UrlEncode(input) {
  return Buffer.from(input, "utf8").toString("base64url");
}
function base64UrlDecode(input) {
  return Buffer.from(input, "base64url").toString("utf8");
}
function signSessionToken(payload, existingIat) {
  const now = Math.floor(Date.now() / 1e3);
  const iat = existingIat ?? now;
  const fullPayload = {
    ...payload,
    iat,
    lastActivity: now,
    exp: iat + SESSION_ABSOLUTE_TTL_SECONDS
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  try {
    const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
    const decoded = JSON.parse(base64UrlDecode(encoded));
    const now = Math.floor(Date.now() / 1e3);
    if (!decoded || typeof decoded.exp !== "number" || typeof decoded.lastActivity !== "number") {
      return null;
    }
    if (decoded.exp < now) return null;
    if (now - decoded.lastActivity > SESSION_IDLE_TTL_SECONDS) return null;
    if (!decoded.userId || !decoded.tenantId || !decoded.role || typeof decoded.tokenVersion !== "number") {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
function parseCookies(req) {
  const header = req.headers.cookie;
  const result = /* @__PURE__ */ Object.create(null);
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key && key !== "__proto__" && key !== "constructor" && key !== "prototype") {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}
function isHttpsRequest(req) {
  if (req.secure) return true;
  const xfProto = req.headers["x-forwarded-proto"];
  if (typeof xfProto === "string" && xfProto.toLowerCase().includes("https")) return true;
  return false;
}
function isAiStudioIframeRequest(req) {
  const xfHost = String(req.headers["x-forwarded-host"] || "").toLowerCase();
  const host = String(req.headers.host || "").toLowerCase();
  const origin = String(req.headers.origin || "").toLowerCase();
  return /^ais-(?:dev|pre)-/.test(xfHost) || xfHost.endsWith(".run.app") || /^ais-(?:dev|pre)-/.test(host) || host.endsWith(".run.app") || origin.includes(".run.app");
}
function buildCookieAttributes(req, maxAgeSec) {
  const https = isHttpsRequest(req);
  const rawEnvSameSite = (process.env.COOKIE_SAMESITE || "").trim().toLowerCase();
  const useNone = rawEnvSameSite === "none" || isAiStudioIframeRequest(req);
  const parts = ["Path=/", "HttpOnly", `Max-Age=${maxAgeSec}`];
  if (useNone) {
    parts.push("SameSite=None");
    parts.push("Secure");
    parts.push("Partitioned");
  } else {
    parts.push("SameSite=Lax");
    if (https) parts.push("Secure");
  }
  return parts;
}
function setSessionCookie(req, res, token) {
  const attrs = buildCookieAttributes(req, SESSION_ABSOLUTE_TTL_SECONDS);
  res.setHeader("Set-Cookie", `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs.join("; ")}`);
}
function clearSessionCookie(req, res) {
  const attrs = buildCookieAttributes(req, 0);
  res.setHeader("Set-Cookie", `${SESSION_COOKIE_NAME}=; ${attrs.join("; ")}`);
}
function createRateLimiter(options) {
  const ipBuckets = /* @__PURE__ */ new Map();
  const secondaryBuckets = /* @__PURE__ */ new Map();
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
  }, 6e4);
  pruneInterval.unref();
  function evaluateBucket(map, key, limit, now) {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { hits: [], lockUntil: 0, lockCount: 0 };
      map.set(key, bucket);
    }
    if (bucket.lockUntil > now) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((bucket.lockUntil - now) / 1e3)) };
    }
    bucket.hits = bucket.hits.filter((ts) => now - ts < options.windowMs);
    if (bucket.hits.length >= limit) {
      if (options.exponentialLockout) {
        bucket.lockCount = Math.min(6, bucket.lockCount + 1);
        const lockoutMs = Math.min(15 * 6e4, 15e3 * Math.pow(2, bucket.lockCount - 1));
        bucket.lockUntil = now + lockoutMs;
        return { blocked: true, retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1e3)) };
      }
      const oldest = bucket.hits[0] || now;
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((options.windowMs - (now - oldest)) / 1e3))
      };
    }
    bucket.hits.push(now);
    return { blocked: false };
  }
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const ipKey = `${options.keyPrefix}:ip:${ip}`;
    const ipCheck = evaluateBucket(ipBuckets, ipKey, options.maxRequests, now);
    if (ipCheck.blocked) {
      res.setHeader("Retry-After", String(ipCheck.retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${ipCheck.retryAfterSec} seconds and try again.`,
        retryAfterSeconds: ipCheck.retryAfterSec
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
          res.setHeader("Retry-After", String(secCheck.retryAfterSec));
          res.status(429).json({
            error: `Too many attempts for this account. Please wait ${secCheck.retryAfterSec} seconds and try again.`,
            retryAfterSeconds: secCheck.retryAfterSec
          });
          return;
        }
      }
    }
    next();
  };
}
var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function scrubObject(value, depth = 0) {
  if (depth > 12 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubObject(item, depth + 1));
  }
  const clean = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k) || k.startsWith("$") || k.includes(".")) {
      continue;
    }
    clean[k] = scrubObject(v, depth + 1);
  }
  return clean;
}
var ALLOWED_UPLOAD_MIMES = /* @__PURE__ */ new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf"
]);
var MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
function decodeAndValidateBase64(dataBase64) {
  const raw = dataBase64.includes(",") ? dataBase64.split(",")[1] || "" : dataBase64;
  const cleaned = raw.replace(/\s+/g, "");
  if (!cleaned || cleaned.length > 3e6 || cleaned.length % 4 !== 0) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return null;
  }
  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return null;
  }
  return buffer;
}
function validateUploadedFile(mimeType, buffer) {
  if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
    return { ok: false, error: "Unsupported file type. Only PNG, JPG, WEBP, and PDF are allowed." };
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: "Empty file upload rejected." };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "File exceeds the 2 MB maximum upload size." };
  }
  if (mimeType === "image/png") {
    const isPng = buffer.length >= 8 && buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71;
    return isPng ? { ok: true, ext: "png" } : { ok: false, error: "Invalid PNG file signature." };
  }
  if (mimeType === "image/jpeg") {
    const isJpg = buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
    return isJpg ? { ok: true, ext: "jpg" } : { ok: false, error: "Invalid JPEG file signature." };
  }
  if (mimeType === "image/webp") {
    const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    return isWebp ? { ok: true, ext: "webp" } : { ok: false, error: "Invalid WEBP file signature." };
  }
  if (mimeType === "application/pdf") {
    const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    return isPdf ? { ok: true, ext: "pdf" } : { ok: false, error: "Invalid PDF file signature." };
  }
  return { ok: false, error: "Unsupported file type." };
}

// server/repo.ts
import fs from "node:fs";
import path from "node:path";
import crypto2 from "node:crypto";

// server/mailer.ts
import nodemailer from "nodemailer";
var EnvMailer = class {
  getProviderName() {
    const provider = (process.env.MAIL_PROVIDER || "").trim().toLowerCase();
    if (provider === "resend" && process.env.RESEND_API_KEY?.trim()) {
      return "resend";
    }
    if (provider === "smtp" && process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
      return "smtp";
    }
    return null;
  }
  isConfigured() {
    return this.getProviderName() !== null;
  }
  async sendMail(input) {
    const provider = this.getProviderName();
    if (!provider) {
      return {
        ok: false,
        configured: false,
        error: "Email delivery is not configured on this server (MAIL_PROVIDER unset)."
      };
    }
    const from = process.env.MAIL_FROM?.trim() || "CentricLabs <noreply@ngomanewealth.co.za>";
    if (provider === "smtp") {
      try {
        const port = Number(process.env.SMTP_PORT) || 587;
        const secure = process.env.SMTP_SECURE === "true" || port === 465;
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST.trim(),
          port,
          secure,
          auth: {
            user: process.env.SMTP_USER.trim(),
            pass: process.env.SMTP_PASS.trim()
          }
        });
        const info = await transporter.sendMail({
          from,
          to: input.to,
          replyTo: input.replyTo,
          subject: input.subject,
          text: input.text,
          attachments: input.attachments?.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: a.contentType
          }))
        });
        return { ok: true, messageId: info.messageId || "smtp-sent", provider: "smtp" };
      } catch (err) {
        return {
          ok: false,
          configured: true,
          error: err instanceof Error ? err.message : "SMTP delivery failed."
        };
      }
    }
    try {
      const apiKey = process.env.RESEND_API_KEY.trim();
      const bodyPayload = {
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text
      };
      if (input.replyTo) bodyPayload.reply_to = input.replyTo;
      if (input.attachments && input.attachments.length > 0) {
        bodyPayload.attachments = input.attachments.map((a) => ({
          filename: a.filename,
          content: a.content.toString("base64")
        }));
      }
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(bodyPayload)
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          ok: false,
          configured: true,
          error: json.message || `Resend returned HTTP ${resp.status}`
        };
      }
      return { ok: true, messageId: json.id || "resend-sent", provider: "resend" };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : "Resend delivery failed."
      };
    }
  }
};
var mailer = new EnvMailer();

// server/repo.ts
var TENANT_QUOTA_BYTES = 100 * 1024 * 1024;
var TENANT_QUOTA_FILES = 500;
var MAX_BACKUPS = 20;
var BACKUP_INTERVAL_MS = 15 * 60 * 1e3;
var UPLOAD_REF_REGEX = /^\/api\/uploads\/(upl-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
function resolveDataDir() {
  const configured = (process.env.DATA_DIR || ".data").trim();
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}
function getPaths() {
  const dataDir = resolveDataDir();
  return {
    dataDir,
    uploadsDir: path.join(dataDir, "uploads"),
    backupsDir: path.join(dataDir, "backups"),
    storePath: path.join(dataDir, "store.json")
  };
}
var storageWarningPrinted = false;
function ensureStorageDirs() {
  const { dataDir, uploadsDir, backupsDir } = getPaths();
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true, mode: 448 });
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true, mode: 448 });
  if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true, mode: 448 });
  if (!storageWarningPrinted && process.env.NODE_ENV === "production" && !process.env.DATA_DIR) {
    storageWarningPrinted = true;
    console.warn(
      `[storage warning] DATA_DIR is unset in production; writing to ${dataDir}. Mount a persistent volume and set DATA_DIR to avoid losing data on container restart.`
    );
  }
}
function createExampleTradersWorkspace(tenantId = "tenant-example-traders") {
  const today = getTodayISO();
  return {
    tenantId,
    products: [
      { id: "prd-1", sku: "SKU-0001", barcode: "6009880123018", name: "EcoFlow 1024Wh Portable Power Station", category: "Solar & Backup", price: 14999, cost: 11200, quantity: 4, lowStockLevel: 5 },
      { id: "prd-2", sku: "SKU-0002", barcode: "6009880123025", name: "550W Monocrystalline Solar Panel", category: "Solar & Backup", price: 2450, cost: 1780, quantity: 18, lowStockLevel: 6 },
      { id: "prd-3", sku: "SKU-0003", barcode: "6009880123032", name: "Ellies Surge Protector Multi-Plug 6-Way", category: "Electrical", price: 349, cost: 210, quantity: 3, lowStockLevel: 10 },
      { id: "prd-4", sku: "SKU-0004", barcode: "6009880123049", name: "Typek A4 Copy Paper Box (5 Reams)", category: "Office Supplies", price: 420, cost: 310, quantity: 42, lowStockLevel: 15 },
      { id: "prd-5", sku: "SKU-0005", barcode: "6009880123056", name: "Brother TN-2355 Toner Cartridge", category: "Office Supplies", price: 980, cost: 640, quantity: 2, lowStockLevel: 5 },
      { id: "prd-6", sku: "SKU-0006", barcode: "6009880123063", name: "Bosch 18V Cordless Drill Kit", category: "Hardware & Tools", price: 2890, cost: 2050, quantity: 9, lowStockLevel: 4 },
      { id: "prd-7", sku: "SKU-0007", barcode: "6009880123070", name: "Makita 115mm Angle Grinder", category: "Hardware & Tools", price: 1650, cost: 1180, quantity: 11, lowStockLevel: 4 },
      { id: "prd-8", sku: "SKU-0008", barcode: "6009880123087", name: "20L Heavy-Duty Industrial Degreaser", category: "Cleaning & Consumables", price: 590, cost: 340, quantity: 16, lowStockLevel: 5 },
      { id: "prd-9", sku: "SKU-0009", barcode: "6009880123094", name: "24000mAh Magnetic Power Bank", category: "Electronics", price: 699, cost: 410, quantity: 22, lowStockLevel: 8 },
      { id: "prd-10", sku: "SKU-0010", barcode: "6009880123108", name: "LTE Dual-SIM Backup Router", category: "Connectivity", price: 1490, cost: 990, quantity: 6, lowStockLevel: 5 },
      { id: "prd-11", sku: "SKU-0011", barcode: "", name: "On-Site Inverter Installation & COC", category: "Services", price: 3500, cost: 1200, quantity: 99, lowStockLevel: 0, isService: true },
      { id: "prd-12", sku: "SKU-0012", barcode: "", name: "Annual Office Equipment Service Call", category: "Services", price: 1250, cost: 400, quantity: 99, lowStockLevel: 0, isService: true }
    ],
    stockMovements: [
      { id: "mov-1", productId: "prd-1", productName: "EcoFlow 1024Wh Portable Power Station", type: "out", quantityChange: -2, reason: "Invoiced Sale (INV-006)", date: offsetDateISO(-2), recordedBy: "Lerato Mokoena" },
      { id: "mov-2", productId: "prd-4", productName: "Typek A4 Copy Paper Box (5 Reams)", type: "in", quantityChange: 30, reason: "Supplier Delivery (Mondi)", date: offsetDateISO(-4), recordedBy: "Sipho Dlamini" },
      { id: "mov-3", productId: "prd-3", productName: "Ellies Surge Protector Multi-Plug 6-Way", type: "adjustment", quantityChange: -1, reason: "Damaged / Write-off", date: offsetDateISO(-6), recordedBy: "Sipho Dlamini" }
    ],
    customers: [
      { id: "cus-1", name: "Dr. Bongani Khumalo", company: "Pretoria East Dental Studio", phone: "+27 82 441 9021", email: "admin@ptadental.co.za", address: "112 Lynnwood Rd, Pretoria, 0081", vatNumber: "4120192831", notes: "Prefers EFT with POP sent via Email.", createdAt: "2024-02-12" },
      { id: "cus-2", name: "Pieter van der Merwe", company: "Van der Merwe Logistics", phone: "+27 83 309 4418", email: "pieter@vdmlogistics.co.za", address: "18 Industrial Rd, Germiston, 1401", vatNumber: "4290184722", notes: "Orders stationery & hardware monthly.", createdAt: "2024-03-04" },
      { id: "cus-3", name: "Nomsa Mabena", company: "Mabena Civil Projects", phone: "+27 72 618 3390", email: "nomsa@mabenacivil.co.za", address: "45 Centurion Ave, Centurion, 0157", vatNumber: "4330198823", notes: "Collects tools early morning.", createdAt: "2024-04-19" },
      { id: "cus-4", name: "Ruan Botha", company: "Tshwane Print & Sign", phone: "+27 84 512 7703", email: "ruan@tshwaneprint.co.za", address: "84 Burnett St, Hatfield, 0083", vatNumber: "4410992811", notes: "Bulk Typek paper & Brother toners.", createdAt: "2024-05-08" },
      { id: "cus-5", name: "Zanele Nkosi", company: "Mamelodi Community Pharmacy", phone: "+27 76 884 1205", email: "accounts@mamelodipharma.co.za", address: "22 Tsamaya Rd, Mamelodi, 0122", notes: "Needs reliable backup power.", createdAt: "2024-06-14" }
    ],
    documents: [
      {
        id: "doc-inv-1",
        type: "invoice",
        number: "INV-001",
        customerId: "cus-1",
        customerName: "Dr. Bongani Khumalo",
        customerCompany: "Pretoria East Dental Studio",
        customerPhone: "+27 82 441 9021",
        customerAddress: "112 Lynnwood Rd, Pretoria, 0081",
        customerVatNumber: "4120192831",
        issueDate: offsetDateISO(-26),
        dueDate: offsetDateISO(-12),
        vatEnabled: true,
        discountPercent: 0,
        status: "Paid",
        payments: [{ id: "pay-1", amount: 21273.85, method: "EFT", date: offsetDateISO(-20), reference: "INV-001", recordedBy: "Thabo Ngomane" }],
        paymentMethod: "EFT",
        paidAt: offsetDateISO(-20),
        items: [
          { id: "li-1", productId: "prd-1", description: "EcoFlow 1024Wh Portable Power Station", quantity: 1, unitPrice: 14999, costPrice: 11200 },
          { id: "li-2", productId: "prd-11", description: "On-Site Inverter Installation & COC", quantity: 1, unitPrice: 3500, costPrice: 1200 }
        ]
      },
      {
        id: "doc-inv-2",
        type: "invoice",
        number: "INV-002",
        customerId: "cus-4",
        customerName: "Ruan Botha",
        customerCompany: "Tshwane Print & Sign",
        customerPhone: "+27 84 512 7703",
        customerAddress: "84 Burnett St, Hatfield, 0083",
        customerVatNumber: "4410992811",
        issueDate: offsetDateISO(-21),
        dueDate: offsetDateISO(-7),
        vatEnabled: true,
        discountPercent: 5,
        status: "Sent",
        notes: "Follow up via Email \u2014 7 days overdue.",
        items: [
          { id: "li-3", productId: "prd-4", description: "Typek A4 Copy Paper Box (5 Reams)", quantity: 12, unitPrice: 420, costPrice: 310 },
          { id: "li-4", productId: "prd-5", description: "Brother TN-2355 Toner Cartridge", quantity: 4, unitPrice: 980, costPrice: 640 }
        ]
      },
      {
        id: "doc-inv-3",
        type: "invoice",
        number: "INV-003",
        customerId: "cus-2",
        customerName: "Pieter van der Merwe",
        customerCompany: "Van der Merwe Logistics",
        customerPhone: "+27 83 309 4418",
        customerAddress: "18 Industrial Rd, Germiston, 1401",
        customerVatNumber: "4290184722",
        issueDate: today,
        dueDate: offsetDateISO(14),
        vatEnabled: true,
        discountPercent: 0,
        status: "Sent",
        items: [
          { id: "li-5", productId: "prd-6", description: "Bosch 18V Cordless Drill Kit", quantity: 2, unitPrice: 2890, costPrice: 2050 },
          { id: "li-6", productId: "prd-7", description: "Makita 115mm Angle Grinder", quantity: 2, unitPrice: 1650, costPrice: 1180 }
        ]
      },
      {
        id: "doc-quo-1",
        type: "quote",
        number: "QUO-001",
        customerId: "cus-5",
        customerName: "Zanele Nkosi",
        customerCompany: "Mamelodi Community Pharmacy",
        customerPhone: "+27 76 884 1205",
        customerAddress: "22 Tsamaya Rd, Mamelodi, 0122",
        issueDate: offsetDateISO(-3),
        dueDate: offsetDateISO(11),
        vatEnabled: true,
        discountPercent: 0,
        status: "Sent",
        items: [
          { id: "li-7", productId: "prd-1", description: "EcoFlow 1024Wh Portable Power Station", quantity: 1, unitPrice: 14999, costPrice: 11200 },
          { id: "li-8", productId: "prd-2", description: "550W Monocrystalline Solar Panel", quantity: 2, unitPrice: 2450, costPrice: 1780 }
        ]
      }
    ],
    expenses: [
      { id: "exp-1", date: offsetDateISO(-18), category: "Rent", supplier: "Hatfield Property Trust", description: "Showroom & Storeroom Rent", amount: 14500, vatAmount: 1891.3, paid: true },
      { id: "exp-2", date: offsetDateISO(-12), category: "Stock", supplier: "Mustek Depot", description: "EcoFlow & LTE Router Stock Replenishment", amount: 18400, vatAmount: 2400, paid: false },
      { id: "exp-3", date: offsetDateISO(-7), category: "Fuel", supplier: "Engen Service Station", description: "Delivery Bakkie Diesel", amount: 1850, vatAmount: 0, paid: true },
      { id: "exp-4", date: offsetDateISO(-3), category: "Data", supplier: "Vodacom Business SA", description: "Fibre + Failover LTE Data", amount: 1299, vatAmount: 169.43, paid: true }
    ],
    staff: [
      { id: "stf-1", name: "Thabo Ngomane", role: "Owner / Managing Director", phone: "+27 82 555 0101", email: "owner@centriclabs.co.za", startDate: "2021-03-01", leaveBalance: 18, clockedIn: false, hoursWorkedToday: 0 },
      { id: "stf-2", name: "Lerato Mokoena", role: "Sales & Counter Lead", phone: "+27 83 412 8890", email: "sales@centriclabs.co.za", startDate: "2022-06-15", leaveBalance: 14, clockedIn: false, hoursWorkedToday: 0, contractRenewalDate: offsetDateISO(18) },
      { id: "stf-3", name: "Sipho Dlamini", role: "Stock & Dispatch Coordinator", phone: "+27 72 901 3342", email: "sipho@exampletraders.co.za", startDate: "2023-02-01", leaveBalance: 11, clockedIn: false, hoursWorkedToday: 0 }
    ],
    timeEntries: [],
    leaveRequests: [
      { id: "lv-1", staffId: "stf-3", staffName: "Sipho Dlamini", type: "Sick", startDate: today, endDate: today, days: 1, reason: "Medical consultation", status: "Approved" },
      { id: "lv-2", staffId: "stf-2", staffName: "Lerato Mokoena", type: "Annual", startDate: offsetDateISO(5), endDate: offsetDateISO(7), days: 3, reason: "Annual leave", status: "Pending" }
    ],
    hrDocs: [
      { id: "hrd-1", staffId: "stf-2", staffName: "Lerato Mokoena", docType: "Employment Contract", fileName: "Lerato_Mokoena_Contract.pdf", uploadedAt: "2025-06-15", fileSize: "420 KB" }
    ],
    hrReminders: [
      { id: "hrr-1", staffId: "stf-2", staffName: "Lerato Mokoena", title: "Annual Employment Contract Renewal", dueDate: offsetDateISO(18), type: "Contract Renewal", completed: false }
    ],
    emailMessages: [
      {
        id: "em-1",
        customerId: "cus-4",
        toEmail: "ruan@tshwaneprint.co.za",
        subject: "Payment Reminder: INV-002",
        body: "Dear Ruan,\n\nFriendly reminder regarding Tax Invoice INV-002. Please forward proof of payment once EFT is processed.\n\nKind regards,\nExample Traders (Pty) Ltd",
        direction: "outbound",
        timestamp: `${offsetDateISO(-1)} 09:15`,
        templateTag: "Overdue Reminder",
        status: "logged-only",
        sentBy: "Thabo Ngomane"
      }
    ],
    settings: {
      companyName: "Example Traders (Pty) Ltd",
      tradingAs: "Example Traders",
      vatNumber: "4190284751",
      regNumber: "2021/482910/07",
      address: "428 Pretorius Street, Hatfield, Pretoria, 0083",
      phone: "+27 12 342 8810",
      email: "orders@exampletraders.co.za",
      vatEnabledByDefault: true,
      currency: "ZAR",
      bankName: "First National Bank (FNB)",
      accountName: "Example Traders (Pty) Ltd",
      accountNumber: encryptSensitiveValue("62849103847"),
      branchCode: "250655",
      accountType: "Gold Business Cheque",
      plan: "growth",
      invoicePrefix: "INV",
      quotePrefix: "QUO",
      creditNotePrefix: "CN",
      nextInvoiceNumber: 4,
      nextQuoteNumber: 2,
      nextCreditNoteNumber: 1,
      allowBackorder: false,
      onboardingCompleted: true
    },
    teamAccess: [
      { id: "usr-owner", name: "Thabo Ngomane", email: "owner@centriclabs.co.za", role: "owner", active: true, emailVerified: true },
      { id: "usr-staff", name: "Lerato Mokoena", email: "sales@centriclabs.co.za", role: "staff", active: true, emailVerified: true },
      { id: "usr-acc", name: "Priya Naidoo", email: "accounts@centriclabs.co.za", role: "accountant", active: true, emailVerified: true }
    ],
    deletionRequests: [],
    auditLog: [],
    lastSynced: nowSASTTime()
  };
}
function createBlankWorkspace(tenantId, companyName, ownerUser) {
  return {
    tenantId,
    products: [],
    stockMovements: [],
    customers: [],
    documents: [],
    expenses: [],
    staff: [
      {
        id: `stf-${crypto2.randomUUID()}`,
        name: ownerUser.name,
        role: "Owner / Managing Director",
        phone: ownerUser.phone || "",
        email: ownerUser.email,
        startDate: getTodayISO(),
        leaveBalance: 15,
        clockedIn: false,
        hoursWorkedToday: 0
      }
    ],
    timeEntries: [],
    leaveRequests: [],
    hrDocs: [],
    hrReminders: [],
    emailMessages: [],
    settings: {
      companyName,
      tradingAs: companyName,
      vatNumber: "",
      regNumber: "",
      address: "",
      phone: ownerUser.phone || "",
      email: ownerUser.email,
      vatEnabledByDefault: false,
      currency: "ZAR",
      bankName: "",
      accountName: companyName,
      accountNumber: "",
      branchCode: "",
      accountType: "Business Cheque",
      logoUrl: void 0,
      plan: "starter",
      invoicePrefix: "INV",
      quotePrefix: "QUO",
      creditNotePrefix: "CN",
      nextInvoiceNumber: 1,
      nextQuoteNumber: 1,
      nextCreditNoteNumber: 1,
      allowBackorder: false,
      onboardingCompleted: false
    },
    teamAccess: [
      {
        id: ownerUser.id,
        name: ownerUser.name,
        email: ownerUser.email,
        role: "owner",
        active: true,
        emailVerified: ownerUser.emailVerified
      }
    ],
    deletionRequests: [],
    auditLog: [],
    lastSynced: nowSASTTime()
  };
}
function getEmptyDatabase() {
  return {
    users: [],
    tenants: {},
    uploads: {},
    deletionRequests: [],
    idempotency: {},
    resetTokens: {},
    verificationTokens: {}
  };
}
function getInitialSeedDatabase() {
  if (process.env.SEED_DEMO !== "true") {
    return getEmptyDatabase();
  }
  const envPw = (process.env.INITIAL_ADMIN_PASSWORD || "").trim();
  const makePassword = (label, email) => {
    if (envPw) return envPw;
    const generated = `Cl-${crypto2.randomBytes(12).toString("base64url")}!1`;
    console.log(`[SEED_DEMO] Generated password for ${label} (${email}): ${generated}`);
    return generated;
  };
  const tenantId = "tenant-example-traders";
  const ownerPw = makePassword("owner", "owner@centriclabs.co.za");
  const staffPw = makePassword("staff", "sales@centriclabs.co.za");
  const accPw = makePassword("accountant", "accounts@centriclabs.co.za");
  return {
    users: [
      {
        id: "usr-owner",
        tenantId,
        name: "Thabo Ngomane",
        email: "owner@centriclabs.co.za",
        passwordHash: hashPasswordSync(ownerPw),
        role: "owner",
        title: "Owner / Managing Director",
        phone: "+27 82 555 0101",
        active: true,
        emailVerified: true,
        tokenVersion: 1
      },
      {
        id: "usr-staff",
        tenantId,
        name: "Lerato Mokoena",
        email: "sales@centriclabs.co.za",
        passwordHash: hashPasswordSync(staffPw),
        role: "staff",
        title: "Sales & Counter Lead",
        phone: "+27 83 412 8890",
        active: true,
        emailVerified: true,
        tokenVersion: 1
      },
      {
        id: "usr-acc",
        tenantId,
        name: "Priya Naidoo",
        email: "accounts@centriclabs.co.za",
        passwordHash: hashPasswordSync(accPw),
        role: "accountant",
        title: "Accountant (View-only)",
        phone: "+27 82 339 7741",
        active: true,
        emailVerified: true,
        tokenVersion: 1
      }
    ],
    tenants: {
      [tenantId]: createExampleTradersWorkspace(tenantId)
    },
    uploads: {},
    deletionRequests: [],
    idempotency: {},
    resetTokens: {},
    verificationTokens: {}
  };
}
var dbCache = null;
var writeTimer = null;
var dirty = false;
var writeCount = 0;
var lastBackupAt = 0;
var isWriting = false;
function normalizeLoadedDb(parsed) {
  return {
    users: (parsed.users || []).map((u) => ({
      ...u,
      active: u.active !== false,
      emailVerified: u.emailVerified !== false,
      tokenVersion: typeof u.tokenVersion === "number" ? u.tokenVersion : 1
    })),
    tenants: Object.fromEntries(
      Object.entries(parsed.tenants || {}).map(([tid, ws]) => [
        tid,
        {
          ...ws,
          timeEntries: ws.timeEntries || [],
          auditLog: ws.auditLog || [],
          deletionRequests: ws.deletionRequests || []
        }
      ])
    ),
    uploads: parsed.uploads || {},
    deletionRequests: parsed.deletionRequests || [],
    idempotency: parsed.idempotency || {},
    resetTokens: parsed.resetTokens || {},
    verificationTokens: parsed.verificationTokens || {}
  };
}
function rotateBackupIfNeeded(storePath, backupsDir) {
  const now = Date.now();
  if (!fs.existsSync(storePath)) return;
  if (writeCount % 20 !== 0 && now - lastBackupAt < BACKUP_INTERVAL_MS) return;
  lastBackupAt = now;
  try {
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    const backupFile = path.join(backupsDir, `store-${stamp}.json`);
    fs.copyFileSync(storePath, backupFile);
    const existing = fs.readdirSync(backupsDir).filter((f) => f.startsWith("store-") && f.endsWith(".json")).sort();
    while (existing.length > MAX_BACKUPS) {
      const oldest = existing.shift();
      if (oldest) {
        fs.unlinkSync(path.join(backupsDir, oldest));
      }
    }
  } catch (err) {
    console.error("[backup error]", err);
  }
}
function performAtomicDiskWrite(db) {
  const { storePath, backupsDir } = getPaths();
  ensureStorageDirs();
  writeCount += 1;
  rotateBackupIfNeeded(storePath, backupsDir);
  const tmpPath = `${storePath}.${crypto2.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), { encoding: "utf8", mode: 384 });
  fs.renameSync(tmpPath, storePath);
}
function flushWritesSync() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (!dirty || !dbCache) return;
  dirty = false;
  performAtomicDiskWrite(dbCache);
}
function scheduleSave(db) {
  dbCache = db;
  dirty = true;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (isWriting || !dirty || !dbCache) return;
    isWriting = true;
    try {
      dirty = false;
      performAtomicDiskWrite(dbCache);
    } finally {
      isWriting = false;
    }
  }, 50);
  writeTimer.unref();
}
function registerShutdownFlush() {
  const onExit = () => {
    try {
      flushWritesSync();
    } catch (err) {
      console.error("[shutdown flush error]", err);
    }
  };
  process.once("SIGTERM", () => {
    onExit();
    process.exit(0);
  });
  process.once("SIGINT", () => {
    onExit();
    process.exit(0);
  });
}
registerShutdownFlush();
function loadDb() {
  if (dbCache) return dbCache;
  ensureStorageDirs();
  const { storePath, dataDir } = getPaths();
  if (fs.existsSync(storePath)) {
    const raw = fs.readFileSync(storePath, "utf8");
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      const corruptPath = path.join(dataDir, `store.corrupt-${stamp}.json`);
      fs.copyFileSync(storePath, corruptPath);
      console.error(
        `CRITICAL: ${storePath} contains invalid JSON. Preserved corrupt file at ${corruptPath}. Refusing to overwrite database.`
      );
      throw err instanceof Error ? err : new Error("Corrupt store.json");
    }
    const obj = parsed;
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.users) || !obj.tenants || typeof obj.tenants !== "object") {
      const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
      const corruptPath = path.join(dataDir, `store.corrupt-${stamp}.json`);
      fs.copyFileSync(storePath, corruptPath);
      console.error(
        `CRITICAL: ${storePath} failed schema validation. Preserved corrupt file at ${corruptPath}. Refusing to overwrite database.`
      );
      throw new Error("Invalid store.json structure");
    }
    dbCache = normalizeLoadedDb(obj);
    return dbCache;
  }
  dbCache = getInitialSeedDatabase();
  performAtomicDiskWrite(dbCache);
  return dbCache;
}
function findUserByEmail(email) {
  const db = loadDb();
  const normalized = email.trim().toLowerCase();
  return db.users.find((u) => u.email.toLowerCase() === normalized);
}
function findUserById(userId) {
  const db = loadDb();
  return db.users.find((u) => u.id === userId);
}
function listTenantUsers(tenantId) {
  const db = loadDb();
  return db.users.filter((u) => u.tenantId === tenantId);
}
function createUserAccount(input) {
  const db = loadDb();
  const userId = `usr-${crypto2.randomUUID()}`;
  const tenantId = `tenant-${crypto2.randomUUID()}`;
  const newUser = {
    id: userId,
    tenantId,
    name: input.name,
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    role: "owner",
    title: "Owner / Managing Director",
    phone: input.phone,
    active: true,
    emailVerified: input.emailVerified,
    tokenVersion: 1,
    consent: input.consent
  };
  db.users.push(newUser);
  db.tenants[tenantId] = createBlankWorkspace(tenantId, input.companyName, newUser);
  scheduleSave(db);
  return newUser;
}
function updateUserRecord(userId, updater) {
  const db = loadDb();
  const idx = db.users.findIndex((u) => u.id === userId);
  if (idx === -1) return null;
  const updated = updater(db.users[idx]);
  db.users[idx] = updated;
  const ws = db.tenants[updated.tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.map(
      (t) => t.id === updated.id ? {
        ...t,
        role: updated.role,
        active: updated.active,
        mustChangePassword: updated.mustChangePassword,
        emailVerified: updated.emailVerified
      } : t
    );
  }
  scheduleSave(db);
  return updated;
}
function bumpUserTokenVersion(userId) {
  updateUserRecord(userId, (u) => ({ ...u, tokenVersion: (u.tokenVersion || 1) + 1 }));
}
function getTenantWorkspace(tenantId) {
  const db = loadDb();
  return db.tenants[tenantId] || null;
}
function updateTenantWorkspace(tenantId, updater) {
  const db = loadDb();
  const existing = db.tenants[tenantId];
  if (!existing) return null;
  const updated = updater(existing);
  updated.lastSynced = nowSASTTime();
  db.tenants[tenantId] = updated;
  scheduleSave(db);
  return updated;
}
function appendAuditLog(tenantId, entry) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return;
  const logEntry = {
    id: `aud-${crypto2.randomUUID()}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    ...entry
  };
  ws.auditLog = [logEntry, ...ws.auditLog || []].slice(0, 1e3);
  scheduleSave(db);
}
function addTeamUserToTenant(tenantId, input) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) throw new Error("Workspace not found");
  const userId = `usr-${crypto2.randomUUID()}`;
  const titleMap = {
    owner: "Owner / Admin",
    staff: "Staff / Sales",
    accountant: "Accountant (View-only)"
  };
  db.users.push({
    id: userId,
    tenantId,
    name: input.name,
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    role: input.role,
    title: titleMap[input.role],
    phone: "",
    active: true,
    mustChangePassword: true,
    emailVerified: input.emailVerified,
    tokenVersion: 1
  });
  const member = {
    id: userId,
    name: input.name,
    email: input.email.toLowerCase(),
    role: input.role,
    active: true,
    mustChangePassword: true,
    emailVerified: input.emailVerified
  };
  ws.teamAccess.push(member);
  scheduleSave(db);
  return member;
}
function updateTeamMemberRole(tenantId, targetUserId, role) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return false;
  const teamEntry = ws.teamAccess.find((u) => u.id === targetUserId);
  const authEntry = db.users.find((u) => u.id === targetUserId && u.tenantId === tenantId);
  if (!teamEntry || !authEntry) return false;
  teamEntry.role = role;
  authEntry.role = role;
  authEntry.title = role === "owner" ? "Owner / Admin" : role === "staff" ? "Staff / Sales" : "Accountant (View-only)";
  authEntry.tokenVersion = (authEntry.tokenVersion || 1) + 1;
  scheduleSave(db);
  return true;
}
function setTeamMemberActive(tenantId, targetUserId, active) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return { ok: false, error: "Workspace not found." };
  const authEntry = db.users.find((u) => u.id === targetUserId && u.tenantId === tenantId);
  const teamEntry = ws.teamAccess.find((t) => t.id === targetUserId);
  if (!authEntry || !teamEntry) return { ok: false, error: "Team member not found." };
  if (!active && authEntry.role === "owner") {
    const activeOwners = db.users.filter(
      (u) => u.tenantId === tenantId && u.role === "owner" && u.active !== false && u.id !== targetUserId
    );
    if (activeOwners.length === 0) {
      return { ok: false, error: "Cannot deactivate the last active Owner." };
    }
  }
  authEntry.active = active;
  teamEntry.active = active;
  authEntry.tokenVersion = (authEntry.tokenVersion || 1) + 1;
  scheduleSave(db);
  return { ok: true };
}
function removeTeamMember(tenantId, targetUserId) {
  const result = deleteUserAccountById(targetUserId, tenantId);
  return result;
}
function getTenantUploadUsage(tenantId) {
  const db = loadDb();
  let count = 0;
  let totalBytes = 0;
  for (const rec of Object.values(db.uploads)) {
    if (rec.tenantId === tenantId) {
      count += 1;
      totalBytes += rec.sizeBytes;
    }
  }
  return { count, totalBytes };
}
function saveUploadedFile(params) {
  const db = loadDb();
  ensureStorageDirs();
  const { uploadsDir } = getPaths();
  const usage = getTenantUploadUsage(params.tenantId);
  if (usage.count >= TENANT_QUOTA_FILES) {
    return { ok: false, error: `Workspace file quota exceeded (max ${TENANT_QUOTA_FILES} files).` };
  }
  if (usage.totalBytes + params.buffer.length > TENANT_QUOTA_BYTES) {
    return { ok: false, error: "Workspace upload storage quota (100 MB) exceeded." };
  }
  const id = `upl-${crypto2.randomUUID()}`;
  const diskFileName = `${id}.${params.ext}`;
  const targetPath = path.join(uploadsDir, diskFileName);
  const { data, encrypted } = encryptBufferIfEnabled(params.buffer);
  fs.writeFileSync(targetPath, data, { mode: 384 });
  const record = {
    id,
    tenantId: params.tenantId,
    uploadedByUserId: params.userId,
    purpose: params.purpose,
    mimeType: params.mimeType,
    originalName: params.originalName,
    diskFileName,
    sizeBytes: params.buffer.length,
    encrypted,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  db.uploads[id] = record;
  scheduleSave(db);
  return { ok: true, record };
}
function getUploadForTenant(uploadId, tenantId) {
  const db = loadDb();
  const { uploadsDir } = getPaths();
  const record = db.uploads[uploadId];
  if (!record || record.tenantId !== tenantId) return null;
  const resolved = path.resolve(uploadsDir, path.basename(record.diskFileName));
  if (!resolved.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  const raw = fs.readFileSync(resolved);
  const buffer = decryptBufferIfNeeded(raw, record.encrypted);
  return { record, buffer };
}
function validateUploadReference(url, tenantId, expectedPurpose) {
  if (typeof url !== "string" || !url.trim()) return void 0;
  const match = UPLOAD_REF_REGEX.exec(url.trim());
  if (!match) return void 0;
  const uploadId = match[1];
  const db = loadDb();
  const rec = db.uploads[uploadId];
  if (!rec || rec.tenantId !== tenantId || rec.purpose !== expectedPurpose) {
    return void 0;
  }
  return `/api/uploads/${uploadId}`;
}
function cleanupOrphanedUploads(tenantId, maxAgeMs = 24 * 3600 * 1e3) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return 0;
  const { uploadsDir } = getPaths();
  const referenced = /* @__PURE__ */ new Set();
  const collect = (u) => {
    if (!u) return;
    const m = UPLOAD_REF_REGEX.exec(u);
    if (m?.[1]) referenced.add(m[1]);
  };
  collect(ws.settings.logoUrl);
  for (const p of ws.products) collect(p.photoUrl);
  for (const e of ws.expenses) collect(e.receiptDataUrl);
  for (const h of ws.hrDocs) collect(h.fileDataUrl);
  const now = Date.now();
  let removed = 0;
  for (const [id, rec] of Object.entries(db.uploads)) {
    if (rec.tenantId !== tenantId) continue;
    if (referenced.has(id)) continue;
    if (now - Date.parse(rec.createdAt) < maxAgeMs) continue;
    const resolved = path.resolve(uploadsDir, path.basename(rec.diskFileName));
    if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
      }
    }
    delete db.uploads[id];
    removed += 1;
  }
  if (removed > 0) scheduleSave(db);
  return removed;
}
function updateUserConsent(userId, params) {
  const db = loadDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return null;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const updated = {
    acceptedTermsAt: params.acceptPolicy || !user.consent?.acceptedTermsAt ? now : user.consent.acceptedTermsAt,
    acceptedPrivacyAt: params.acceptPolicy || !user.consent?.acceptedPrivacyAt ? now : user.consent.acceptedPrivacyAt,
    policyVersion: params.acceptPolicy ? params.policyVersion : user.consent?.policyVersion || params.policyVersion,
    marketingOptIn: params.marketingOptIn,
    ip: params.ip || user.consent?.ip,
    userAgent: params.userAgent || user.consent?.userAgent
  };
  user.consent = updated;
  scheduleSave(db);
  return updated;
}
function addDeletionRequest(tenantId, reqInput) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return null;
  const list = ws.deletionRequests || [];
  const nextNum = String(db.deletionRequests.length + list.length + 1).padStart(4, "0");
  const created = {
    ...reqInput,
    id: `del-${crypto2.randomUUID()}`,
    reference: `DEL-${nextNum}`,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  ws.deletionRequests = [created, ...list];
  db.deletionRequests = [
    {
      ...created,
      tenantId,
      companyName: ws.settings.companyName
    },
    ...db.deletionRequests
  ].slice(0, 2e3);
  scheduleSave(db);
  console.info(
    `[POPIA DELETION QUEUE] ${created.reference} | tenant=${tenantId} (${ws.settings.companyName}) | scope=${created.scope} | status=${created.status} | by=${created.requestedByEmail}`
  );
  const ioEmail = (process.env.INFORMATION_OFFICER_EMAIL || "info@ngomanewealth.co.za").trim();
  if (mailer.isConfigured() && ioEmail) {
    void mailer.sendMail({
      to: ioEmail,
      subject: `[CentricLabs POPIA] Deletion Request ${created.reference} (${created.status})`,
      text: `Reference: ${created.reference}
Tenant: ${ws.settings.companyName} (${tenantId})
Scope: ${created.scope}
Target: ${created.targetLabel}
Requested By: ${created.requestedByName} (${created.requestedByEmail})
Status: ${created.status}
Reason: ${created.reason}
Timestamp: ${created.createdAt}`
    });
  }
  return created;
}
function anonymizeOrDeleteCustomerRecord(tenantId, customerId) {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return { ok: false, retainedFinancialDocCount: 0 };
  const exists = ws.customers.some((c) => c.id === customerId);
  if (!exists) return { ok: false, retainedFinancialDocCount: 0 };
  ws.customers = ws.customers.filter((c) => c.id !== customerId);
  ws.emailMessages = ws.emailMessages.filter((m) => m.customerId !== customerId);
  let retainedFinancialDocCount = 0;
  ws.documents = ws.documents.map((doc) => {
    if (doc.customerId !== customerId) return doc;
    retainedFinancialDocCount += 1;
    return {
      ...doc,
      customerName: "Erased Customer (SARS Tax Retention)",
      customerCompany: "Erased Customer Record",
      customerPhone: "",
      customerAddress: void 0,
      customerVatNumber: void 0,
      notes: void 0
    };
  });
  scheduleSave(db);
  return { ok: true, retainedFinancialDocCount };
}
function deleteUserAccountById(userId, tenantId) {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId && u.tenantId === tenantId);
  if (!target) return { ok: false, error: "User account not found." };
  const tenantUsers = db.users.filter((u) => u.tenantId === tenantId);
  if (tenantUsers.length === 1) {
    deleteTenantWorkspace(tenantId);
    return { ok: true, workspaceDeleted: true };
  }
  const remainingOwners = tenantUsers.filter((u) => u.id !== userId && u.role === "owner" && u.active !== false);
  if (target.role === "owner" && remainingOwners.length === 0) {
    return {
      ok: false,
      error: 'Assign another active Owner before deleting your account, or choose "Erase Entire Workspace".'
    };
  }
  const targetEmail = target.email.toLowerCase();
  db.users = db.users.filter((u) => u.id !== userId);
  const ws = db.tenants[tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.filter((t) => t.id !== userId);
    const matchingStaffIds = new Set(
      ws.staff.filter((s) => s.email.toLowerCase() === targetEmail).map((s) => s.id)
    );
    ws.staff = ws.staff.filter((s) => s.email.toLowerCase() !== targetEmail);
    ws.leaveRequests = ws.leaveRequests.filter((l) => !matchingStaffIds.has(l.staffId));
    ws.timeEntries = ws.timeEntries.filter((te) => !matchingStaffIds.has(te.staffId));
    ws.hrDocs = ws.hrDocs.filter((h) => !matchingStaffIds.has(h.staffId));
    ws.hrReminders = ws.hrReminders.filter((hr) => !matchingStaffIds.has(hr.staffId));
  }
  scheduleSave(db);
  return { ok: true, workspaceDeleted: false };
}
function deleteTenantWorkspace(tenantId) {
  const db = loadDb();
  if (!db.tenants[tenantId]) return false;
  const { uploadsDir } = getPaths();
  for (const [uplId, rec] of Object.entries(db.uploads)) {
    if (rec.tenantId === tenantId) {
      const resolved = path.resolve(uploadsDir, path.basename(rec.diskFileName));
      if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
        }
      }
      delete db.uploads[uplId];
    }
  }
  db.users = db.users.filter((u) => u.tenantId !== tenantId);
  delete db.tenants[tenantId];
  scheduleSave(db);
  return true;
}
function getIdempotentResponse(tenantId, method, reqPath, key) {
  const db = loadDb();
  const composite = `${tenantId}:${method}:${reqPath}:${key}`;
  const rec = db.idempotency[composite];
  if (!rec) return null;
  if (Date.now() - rec.createdAt > 24 * 3600 * 1e3) {
    delete db.idempotency[composite];
    return null;
  }
  return rec;
}
function saveIdempotentResponse(tenantId, method, reqPath, key, statusCode, body) {
  const db = loadDb();
  const composite = `${tenantId}:${method}:${reqPath}:${key}`;
  db.idempotency[composite] = {
    key,
    tenantId,
    method,
    path: reqPath,
    statusCode,
    body,
    createdAt: Date.now()
  };
  const keys = Object.keys(db.idempotency);
  if (keys.length > 1e3) {
    const cutoff = Date.now() - 24 * 3600 * 1e3;
    for (const k of keys) {
      if ((db.idempotency[k]?.createdAt || 0) < cutoff) {
        delete db.idempotency[k];
      }
    }
  }
  scheduleSave(db);
}
function createPasswordResetToken(userId) {
  const db = loadDb();
  const rawToken = crypto2.randomBytes(32).toString("base64url");
  const tokenHash = hashOneTimeToken(rawToken);
  db.resetTokens[tokenHash] = {
    tokenHash,
    userId,
    expiresAt: Date.now() + 60 * 60 * 1e3
    // 1 hour
  };
  scheduleSave(db);
  return rawToken;
}
function consumePasswordResetToken(rawToken) {
  const db = loadDb();
  const tokenHash = hashOneTimeToken(rawToken);
  const rec = db.resetTokens[tokenHash];
  if (!rec) return null;
  delete db.resetTokens[tokenHash];
  scheduleSave(db);
  if (rec.expiresAt < Date.now()) return null;
  return db.users.find((u) => u.id === rec.userId) || null;
}
function createEmailVerificationToken(userId) {
  const db = loadDb();
  const rawToken = crypto2.randomBytes(32).toString("base64url");
  const tokenHash = hashOneTimeToken(rawToken);
  db.verificationTokens[tokenHash] = {
    tokenHash,
    userId,
    expiresAt: Date.now() + 24 * 60 * 60 * 1e3
    // 24 hours
  };
  scheduleSave(db);
  return rawToken;
}
function consumeEmailVerificationToken(rawToken) {
  const db = loadDb();
  const tokenHash = hashOneTimeToken(rawToken);
  const rec = db.verificationTokens[tokenHash];
  if (!rec) return null;
  delete db.verificationTokens[tokenHash];
  if (rec.expiresAt < Date.now()) {
    scheduleSave(db);
    return null;
  }
  const user = db.users.find((u) => u.id === rec.userId);
  if (!user) return null;
  user.emailVerified = true;
  const ws = db.tenants[user.tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.map((t) => t.id === user.id ? { ...t, emailVerified: true } : t);
  }
  scheduleSave(db);
  return user;
}
function listUploadsForTenant(tenantId) {
  const db = loadDb();
  return Object.values(db.uploads).filter((u) => u.tenantId === tenantId);
}

// shared/money.ts
var SA_VAT_RATE = 0.15;
function roundHalfUpCents(amount) {
  if (!Number.isFinite(amount)) return 0;
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  return sign * Math.round((abs + 1e-9) * 100);
}
function centsToRands(cents) {
  return Math.round(cents) / 100;
}
function roundMoney(amount) {
  return centsToRands(roundHalfUpCents(amount));
}
function calcLineTotalsCents(item) {
  const qty = Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
  const unitCents = roundHalfUpCents(item.unitPrice || 0);
  const grossCents = Math.round(qty * unitCents);
  const lineDiscountPct = Math.min(100, Math.max(0, item.discountPercent || 0));
  const lineDiscountCents = Math.round(grossCents * (lineDiscountPct / 100));
  const netCents = Math.max(0, grossCents - lineDiscountCents);
  const costCents = Math.round(qty * roundHalfUpCents(item.costPrice || 0));
  return {
    grossCents,
    lineDiscountCents,
    netCents,
    costCents
  };
}
function calcDocumentTotals(doc) {
  let subtotalCents = 0;
  let totalCostCents = 0;
  for (const item of doc.items) {
    const line = calcLineTotalsCents(item);
    subtotalCents += line.netCents;
    totalCostCents += line.costCents;
  }
  const docDiscountPct = Math.min(100, Math.max(0, doc.discountPercent || 0));
  const discountCents = Math.round(subtotalCents * (docDiscountPct / 100));
  const afterDiscountCents = Math.max(0, subtotalCents - discountCents);
  const vatCents = doc.vatEnabled ? Math.round(afterDiscountCents * SA_VAT_RATE) : 0;
  const totalCents = afterDiscountCents + vatCents;
  return {
    subtotal: centsToRands(subtotalCents),
    discountAmount: centsToRands(discountCents),
    afterDiscount: centsToRands(afterDiscountCents),
    vatAmount: centsToRands(vatCents),
    total: centsToRands(totalCents),
    totalCost: centsToRands(totalCostCents),
    subtotalCents,
    discountCents,
    afterDiscountCents,
    vatCents,
    totalCents,
    totalCostCents
  };
}
function getDocumentPaymentsTotalCents(doc) {
  if (Array.isArray(doc.payments) && doc.payments.length > 0) {
    return doc.payments.reduce((sum, p) => sum + roundHalfUpCents(p.amount), 0);
  }
  if (doc.status === "Paid") {
    return calcDocumentTotals(doc).totalCents;
  }
  return 0;
}
function getDocumentBalance(doc) {
  const totals = calcDocumentTotals(doc);
  const paidCents = getDocumentPaymentsTotalCents(doc);
  const balanceCents = Math.max(0, totals.totalCents - paidCents);
  return {
    totalCents: totals.totalCents,
    paidCents,
    balanceCents,
    total: totals.total,
    paidAmount: centsToRands(paidCents),
    balanceDue: centsToRands(balanceCents)
  };
}
function formatZAR(amount, showDecimals = true) {
  const safe = Number.isFinite(amount) ? amount : 0;
  const cents = roundHalfUpCents(safe);
  const isNegative = cents < 0;
  const absRands = Math.abs(cents) / 100;
  const fractionDigits = showDecimals ? 2 : 0;
  const formatter = new Intl.NumberFormat("en-US", {
    useGrouping: true,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  });
  const parts = formatter.formatToParts(absRands);
  const formattedNumber = parts.map((part) => {
    if (part.type === "group") return " ";
    return part.value;
  }).join("");
  return isNegative ? `-R ${formattedNumber}` : `R ${formattedNumber}`;
}

// server/permissions.ts
var ROLE_MATRIX = {
  owner: {
    workspace: ["read"],
    customers: ["read", "create", "update", "delete"],
    customer_notes: ["read", "update"],
    products: ["read", "create", "update"],
    stock_adjust: ["create"],
    documents: ["read", "create", "update"],
    document_void: ["create"],
    credit_note: ["create"],
    payments: ["create"],
    expenses: ["read", "create", "update"],
    staff: ["read", "create", "update"],
    leave: ["read", "create"],
    leave_decide: ["update"],
    hr: ["read", "create", "update"],
    email: ["read", "create"],
    settings: ["read", "update"],
    team: ["read", "create", "update", "delete"],
    audit: ["read"],
    backorder: ["create"]
  },
  staff: {
    workspace: ["read"],
    customers: ["read", "create", "update"],
    customer_notes: ["read", "update"],
    products: ["read", "create", "update"],
    stock_adjust: ["create"],
    documents: ["read", "create", "update"],
    payments: ["create"],
    staff: ["read_own", "update"],
    leave: ["read_own", "create"],
    email: ["read", "create"],
    settings: ["read"]
  },
  accountant: {
    workspace: ["read"],
    customers: ["read"],
    products: ["read"],
    documents: ["read", "export"],
    expenses: ["read", "export"],
    settings: ["read"]
  }
};
function canPerform(role, resource, action) {
  const allowed = ROLE_MATRIX[role]?.[resource];
  return Array.isArray(allowed) && allowed.includes(action);
}
function canAccessUploadPurpose(role, purpose) {
  if (role === "owner") return true;
  if (role === "staff") {
    return purpose === "product-photo" || purpose === "logo";
  }
  if (role === "accountant") {
    return purpose === "receipt" || purpose === "product-photo" || purpose === "logo";
  }
  return false;
}
function canUploadForPurpose(role, purpose) {
  if (role === "owner") return true;
  if (role === "staff") return purpose === "product-photo";
  return false;
}
function getPriceOverridePolicy(role) {
  if (role === "owner") {
    return { canOverrideUnitPrice: true, maxLineDiscountPercent: 100, maxDocumentDiscountPercent: 50 };
  }
  if (role === "staff") {
    return { canOverrideUnitPrice: false, maxLineDiscountPercent: 15, maxDocumentDiscountPercent: 15 };
  }
  return { canOverrideUnitPrice: false, maxLineDiscountPercent: 0, maxDocumentDiscountPercent: 0 };
}
function deriveDocumentStatus(doc, todayISO) {
  if (doc.status === "Voided" || doc.status === "Converted" || doc.status === "Paid") {
    return doc.status;
  }
  if (doc.type === "credit_note") {
    return doc.status;
  }
  if (doc.type === "quote") {
    if ((doc.status === "Draft" || doc.status === "Sent") && doc.dueDate < todayISO) {
      return "Expired";
    }
    return doc.status;
  }
  if (doc.status === "Draft") return "Draft";
  const totalCents = calcDocumentTotals(doc).totalCents;
  const paidCents = getDocumentPaymentsTotalCents(doc);
  if (paidCents >= totalCents && totalCents > 0) {
    return "Paid";
  }
  if (doc.dueDate < todayISO) {
    return "Overdue";
  }
  if (paidCents > 0) {
    return "Partially Paid";
  }
  return "Sent";
}
function computeStaffMetrics(staff, timeEntries, leaveRequests, now = /* @__PURE__ */ new Date()) {
  const todayISO = getTodayISO(now);
  const weekStartISO = getSAWeekStartISO(now);
  const entries = timeEntries || [];
  return staff.map((member) => {
    const memberEntries = entries.filter((e) => e.staffId === member.id);
    const activeEntry = memberEntries.find((e) => !e.clockOut);
    let todayHours = 0;
    let weekHours = 0;
    for (const entry of memberEntries) {
      if (entry.date < weekStartISO && entry.date !== todayISO) continue;
      let dur = entry.durationHours || 0;
      if (!entry.clockOut) {
        const startMs = Date.parse(entry.clockIn);
        if (Number.isFinite(startMs)) {
          dur = Math.max(0, (now.getTime() - startMs) / 36e5);
        }
      }
      if (entry.date === todayISO) {
        todayHours += dur;
      }
      if (entry.date >= weekStartISO && entry.date <= todayISO) {
        weekHours += dur;
      }
    }
    const approvedLeave = leaveRequests.filter((r) => r.staffId === member.id && r.status === "Approved");
    const sickUsed = approvedLeave.filter((r) => r.type === "Sick").reduce((s, r) => s + r.days, 0);
    const familyUsed = approvedLeave.filter((r) => r.type === "Family Responsibility").reduce((s, r) => s + r.days, 0);
    const activeClockTime = activeEntry ? new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Johannesburg",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(new Date(activeEntry.clockIn)) : void 0;
    return {
      ...member,
      clockedIn: Boolean(activeEntry),
      clockInTime: activeClockTime,
      hoursWorkedToday: Number(todayHours.toFixed(2)),
      hoursWorkedWeek: Number(weekHours.toFixed(2)),
      sickLeaveUsed: sickUsed,
      familyLeaveUsed: familyUsed
    };
  });
}
function maskBankAccountNumber(raw) {
  const plain = decryptSensitiveValue(raw);
  if (!plain) return "";
  if (plain.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, plain.length - 4))}${plain.slice(-4)}`;
}
function isWorkspaceOnboardingReady(settings) {
  return Boolean(
    settings.companyName.trim() && settings.address.trim() && settings.bankName.trim() && decryptSensitiveValue(settings.accountNumber).trim() && settings.branchCode.trim()
  );
}
function isSupplierTaxInvoiceEligible(settings, vatEnabled) {
  return Boolean(vatEnabled && isValidSAVatNumber(settings.vatNumber));
}
function serializeSettingsForRole(settings, role) {
  const decryptedAccount = decryptSensitiveValue(settings.accountNumber);
  return {
    ...settings,
    accountNumber: role === "owner" ? decryptedAccount : maskBankAccountNumber(decryptedAccount),
    onboardingCompleted: isWorkspaceOnboardingReady(settings)
  };
}
function serializeWorkspaceForRole(ws, auth) {
  const todayISO = getTodayISO();
  const documents = ws.documents.map((d) => ({
    ...d,
    status: deriveDocumentStatus(d, todayISO)
  }));
  const computedStaff = computeStaffMetrics(ws.staff, ws.timeEntries, ws.leaveRequests);
  const ownEmail = auth.email.toLowerCase();
  let customers = ws.customers;
  if (auth.role === "accountant") {
    customers = ws.customers.map((c) => ({ ...c, notes: "" }));
  }
  let staff = [];
  if (auth.role === "owner") {
    staff = computedStaff;
  } else if (auth.role === "staff") {
    staff = computedStaff.filter((s) => s.email.toLowerCase() === ownEmail);
  }
  const ownStaffIds = new Set(staff.map((s) => s.id));
  const leaveRequests = auth.role === "owner" ? ws.leaveRequests : auth.role === "staff" ? ws.leaveRequests.filter((r) => ownStaffIds.has(r.staffId)) : [];
  const allDeletionRequests = ws.deletionRequests || [];
  const deletionRequests = auth.role === "owner" ? allDeletionRequests : allDeletionRequests.filter((r) => r.requestedByUserId === auth.userId);
  return {
    products: ws.products,
    stockMovements: auth.role === "accountant" ? [] : ws.stockMovements,
    customers,
    documents,
    expenses: auth.role === "staff" ? [] : ws.expenses,
    staff,
    leaveRequests,
    hrDocs: auth.role === "owner" ? ws.hrDocs : [],
    hrReminders: auth.role === "owner" ? ws.hrReminders : [],
    emailMessages: auth.role === "accountant" ? [] : ws.emailMessages,
    settings: serializeSettingsForRole(ws.settings, auth.role),
    teamAccess: auth.role === "owner" ? ws.teamAccess : [],
    deletionRequests,
    auditLog: auth.role === "owner" ? (ws.auditLog || []).slice(0, 100) : [],
    lastSynced: ws.lastSynced
  };
}

// server/pdf.ts
import PDFDocument from "pdfkit";
function getLegalDocumentHeading(doc, settings) {
  if (doc.type === "quote") return "Quotation";
  if (doc.type === "credit_note") return "Credit Note";
  if (doc.vatEnabled && isValidSAVatNumber(settings.vatNumber)) {
    return "Tax Invoice";
  }
  return "Invoice";
}
async function generateDocumentPdfBuffer(doc, settings) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margin: 42 });
    const chunks = [];
    pdf.on("data", (chunk) => chunks.push(chunk));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
    const heading = getLegalDocumentHeading(doc, settings);
    const totals = calcDocumentTotals(doc);
    const balance = getDocumentBalance(doc);
    pdf.fillColor("#1A2B4A").fontSize(18).font("Helvetica-Bold").text(settings.companyName || "Workspace", 42, 42);
    pdf.fillColor("#475569").fontSize(9).font("Helvetica");
    let yLeft = 66;
    if (settings.address) {
      pdf.text(settings.address, 42, yLeft, { width: 260 });
      yLeft = pdf.y + 2;
    }
    const taxLine = [
      settings.regNumber ? `Reg: ${settings.regNumber}` : "",
      settings.vatNumber ? `VAT No: ${settings.vatNumber}` : "Not VAT registered"
    ].filter(Boolean).join(" \xB7 ");
    pdf.text(taxLine, 42, yLeft);
    yLeft = pdf.y + 2;
    const contactLine = [settings.phone, settings.email].filter(Boolean).join(" \xB7 ");
    if (contactLine) {
      pdf.text(contactLine, 42, yLeft);
      yLeft = pdf.y + 2;
    }
    pdf.fillColor("#156363").fontSize(10).font("Helvetica-Bold").text(heading.toUpperCase(), 340, 42, { align: "right", width: 213 });
    pdf.fillColor("#1A2B4A").fontSize(16).font("Helvetica-Bold").text(doc.number, 340, 56, { align: "right", width: 213 });
    pdf.fillColor("#475569").fontSize(9).font("Helvetica");
    pdf.text(`Issued: ${formatDisplayDate(doc.issueDate)}`, 340, 78, { align: "right", width: 213 });
    pdf.text(
      `${doc.type === "quote" ? "Valid Until" : "Due Date"}: ${formatDisplayDate(doc.dueDate)}`,
      340,
      91,
      { align: "right", width: 213 }
    );
    pdf.text(`Status: ${doc.status}`, 340, 104, { align: "right", width: 213 });
    const dividerY = Math.max(yLeft, 122) + 8;
    pdf.moveTo(42, dividerY).lineTo(553, dividerY).strokeColor("#CBD5E1").lineWidth(1).stroke();
    const blockY = dividerY + 14;
    pdf.fillColor("#64748B").fontSize(8.5).font("Helvetica-Bold").text("BILLED TO", 42, blockY);
    pdf.fillColor("#0F172A").fontSize(10.5).font("Helvetica-Bold").text(doc.customerCompany || doc.customerName, 42, blockY + 13);
    pdf.fillColor("#334155").fontSize(9).font("Helvetica").text(doc.customerName, 42, pdf.y + 2);
    if (doc.customerAddress) pdf.text(doc.customerAddress, 42, pdf.y + 2, { width: 250 });
    if (doc.customerPhone) pdf.text(doc.customerPhone, 42, pdf.y + 2);
    if (doc.customerVatNumber) pdf.text(`Customer VAT: ${doc.customerVatNumber}`, 42, pdf.y + 2);
    const leftEnd = pdf.y;
    pdf.fillColor("#64748B").fontSize(8.5).font("Helvetica-Bold").text("EFT BANKING DETAILS", 320, blockY, { align: "right", width: 233 });
    pdf.fillColor("#0F172A").fontSize(9.5).font("Helvetica-Bold").text(settings.bankName || "Not configured", 320, blockY + 13, { align: "right", width: 233 });
    pdf.fillColor("#334155").fontSize(9).font("Helvetica");
    if (settings.accountNumber) {
      pdf.text(`Acc: ${settings.accountNumber} \xB7 Branch: ${settings.branchCode || "\u2014"}`, 320, blockY + 26, { align: "right", width: 233 });
    }
    pdf.text(`Ref: ${doc.number}`, 320, blockY + 39, { align: "right", width: 233 });
    let tableY = Math.max(leftEnd, blockY + 58) + 18;
    pdf.rect(42, tableY, 511, 22).fill("#F8FAFC");
    pdf.fillColor("#475569").fontSize(8.5).font("Helvetica-Bold");
    pdf.text("Description", 48, tableY + 7, { width: 245 });
    pdf.text("Qty", 298, tableY + 7, { width: 50, align: "right" });
    pdf.text("Unit Price", 355, tableY + 7, { width: 85, align: "right" });
    pdf.text("Line Total", 445, tableY + 7, { width: 102, align: "right" });
    tableY += 26;
    for (const item of doc.items) {
      if (tableY > 710) {
        pdf.addPage();
        tableY = 48;
      }
      const lineNet = centsToRands(calcLineTotalsCents(item).netCents);
      const label = item.discountPercent ? `${item.description} (${item.discountPercent}% disc.)` : item.description;
      pdf.fillColor("#0F172A").fontSize(9).font("Helvetica");
      pdf.text(label, 48, tableY, { width: 245 });
      const rowBottom = Math.max(pdf.y, tableY + 14);
      pdf.text(String(item.quantity), 298, tableY, { width: 50, align: "right" });
      pdf.text(formatZAR(item.unitPrice), 355, tableY, { width: 85, align: "right" });
      pdf.font("Helvetica-Bold").text(formatZAR(lineNet), 445, tableY, { width: 102, align: "right" });
      tableY = rowBottom + 6;
      pdf.moveTo(42, tableY).lineTo(553, tableY).strokeColor("#E2E8F0").lineWidth(0.5).stroke();
      tableY += 6;
    }
    const summaryY = Math.min(730, tableY + 12);
    pdf.fillColor("#475569").fontSize(9).font("Helvetica");
    let sy = summaryY;
    pdf.text("Subtotal (Excl. VAT)", 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.subtotal), 450, sy, { width: 97, align: "right" });
    sy += 15;
    if (doc.discountPercent > 0) {
      pdf.text(`Discount (${doc.discountPercent}%)`, 340, sy, { width: 110 });
      pdf.text(`-${formatZAR(totals.discountAmount)}`, 450, sy, { width: 97, align: "right" });
      sy += 15;
    }
    pdf.text(`SA VAT (${doc.vatEnabled ? "15%" : "0%"})`, 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.vatAmount), 450, sy, { width: 97, align: "right" });
    sy += 18;
    pdf.moveTo(340, sy - 4).lineTo(553, sy - 4).strokeColor("#CBD5E1").lineWidth(1).stroke();
    pdf.fillColor("#1A2B4A").fontSize(11).font("Helvetica-Bold");
    pdf.text("Total (ZAR)", 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.total), 450, sy, { width: 97, align: "right" });
    sy += 18;
    if (doc.type === "invoice" && balance.paidCents > 0) {
      pdf.fillColor("#156363").fontSize(9).font("Helvetica");
      pdf.text("Amount Paid", 340, sy, { width: 110 });
      pdf.text(formatZAR(balance.paidAmount), 450, sy, { width: 97, align: "right" });
      sy += 14;
      pdf.fillColor("#0F172A").font("Helvetica-Bold");
      pdf.text("Balance Due", 340, sy, { width: 110 });
      pdf.text(formatZAR(balance.balanceDue), 450, sy, { width: 97, align: "right" });
    }
    if (doc.notes) {
      pdf.fillColor("#475569").fontSize(8.5).font("Helvetica").text(`Notes: ${doc.notes}`, 42, summaryY, { width: 270 });
    }
    if (doc.voidReason) {
      pdf.fillColor("#B91C1C").fontSize(9).font("Helvetica-Bold").text(`VOIDED: ${doc.voidReason}`, 42, summaryY + 34, { width: 270 });
    }
    pdf.end();
  });
}

// src/data/legalPolicies.ts
var POLICY_VERSION = "2026-11-v2";
var PLATFORM_BUSINESS_DETAILS = {
  brandName: "CentricLabs",
  productName: "CentricLabs SME Suite",
  legalEntity: "Ngomane Investment Group (Pty) Ltd",
  registrationNumber: "CIPC Reg. Pending / Verify Before Go-Live",
  informationOfficerStatus: "Elly Ngomane (Internal IO \u2014 Information Regulator registration reference pending)",
  tradingAs: "CentricLabs by Ngomane Investment Group",
  contactEmail: "info@ngomanewealth.co.za",
  supportEmail: "info@ngomanewealth.co.za",
  phone: "+27 (0) 81 268 3954",
  informationOfficer: "Elly Ngomane (Information Officer)",
  address: "Germiston, Gauteng, South Africa, 1401",
  jurisdiction: "Republic of South Africa",
  effectiveDate: "15 November 2026"
};
var LEGAL_DOCUMENTS = {
  privacy: {
    key: "privacy",
    title: "Privacy Policy (POPIA Compliant)",
    subtitle: "Accurate disclosure of how Ngomane Investment Group (Pty) Ltd processes and protects data under POPIA.",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "1. Responsible Party, Registration & Information Officer",
        paragraphs: [
          `${PLATFORM_BUSINESS_DETAILS.legalEntity} ("CentricLabs", "we", "us") operates ${PLATFORM_BUSINESS_DETAILS.productName} from ${PLATFORM_BUSINESS_DETAILS.address}. Communication sent from ${PLATFORM_BUSINESS_DETAILS.contactEmail} uses our parent company domain (ngomanewealth.co.za).`,
          `CIPC Reg.: ${PLATFORM_BUSINESS_DETAILS.registrationNumber}.`,
          `Information Officer: ${PLATFORM_BUSINESS_DETAILS.informationOfficerStatus} \xB7 Email: ${PLATFORM_BUSINESS_DETAILS.contactEmail} \xB7 Phone: ${PLATFORM_BUSINESS_DETAILS.phone}.`
        ]
      },
      {
        heading: "2. Data Minimisation & Special Personal Information (Leave Reasons)",
        paragraphs: [
          "We collect only the information needed to run your isolated SME workspace: full name, work email address, salted scrypt password hash, company name, and optional South African business phone number. Consent timestamps, policy version, IP address, and user-agent are recorded at registration or policy update for compliance auditability.",
          "Special Personal Information under POPIA Section 26 & 32: Leave requests may include sick leave or family-responsibility reasons supplied by employees. Lawful basis is compliance with Basic Conditions of Employment Act (BCEA) obligations. Access to leave reasons and HR files is strictly restricted to workspace Owners only \u2014 Staff see only their own records, and Accountants have zero access."
        ]
      },
      {
        heading: "3. Sub-Processors & Zero External Font Tracking",
        paragraphs: [
          "All fonts (DM Sans, Plus Jakarta Sans, JetBrains Mono) are self-hosted with the application so user IP addresses are never transmitted to Google Fonts or third-party CDNs. Zero analytics, ad pixels, or profiling SDKs are loaded.",
          "When the operator configures transactional email (SMTP or Resend) or cloud hosting outside South Africa, recipient email addresses and transactional PDF invoices are transmitted solely to deliver requested emails or host the service (POPIA Section 72 cross-border contractual necessity)."
        ]
      },
      {
        heading: "4. Security Controls & Optional Encryption at Rest",
        paragraphs: [
          "Passwords are hashed asynchronously with salted Node.js scrypt; sessions use HMAC-SHA256 cookies marked HttpOnly, SameSite=Lax (or SameSite=None; Secure; Partitioned in preview frames), with server-side tokenVersion revocation, 2-hour idle timeout, and 8-hour absolute limit. Uploaded files undergo magic-byte validation, sandbox headers, and purpose-based role checks.",
          "At-rest storage: application data is stored in protected JSON storage and file uploads with restricted directory permissions (0700/0600). Sensitive bank account numbers and uploaded files are additionally encrypted at rest with AES-256-GCM whenever the server DATA_ENCRYPTION_KEY is configured by the operator."
        ]
      },
      {
        heading: "5. POPIA Deletion vs SARS 5-Year Financial Retention",
        paragraphs: [
          "Under Sections 23 and 24 of POPIA, you can export your role-scoped JSON dataset or submit deletion requests inside Privacy & Legal. Platform deletion requests are queued centrally for Information Officer review (and emailed when mail delivery is enabled).",
          'Important SARS Tax Law rule: South African tax legislation (Tax Administration Act) requires retaining financial invoices, credit notes, and VAT figures for 5 years. When a Customer record is erased immediately, we permanently delete their CRM profile, contact details, address, VAT number, and emails, while anonymising their name/phone on historical invoices/quotes ("Erased Customer (SARS Tax Retention)") so tax ledgers remain intact. Sole-user account deletion erases the entire workspace.',
          "Unresolved complaints may be escalated to the Information Regulator (South Africa) at inforeg@justice.gov.za."
        ]
      }
    ]
  },
  terms: {
    key: "terms",
    title: "Terms of Service",
    subtitle: "Clear, plain-language terms governing use of CentricLabs SME Suite in South Africa.",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "1. Agreement & Eligibility",
        paragraphs: [
          `By creating a workspace or signing in to ${PLATFORM_BUSINESS_DETAILS.productName}, you agree to these Terms with ${PLATFORM_BUSINESS_DETAILS.legalEntity}. You confirm you are authorised to act on behalf of your business.`
        ]
      },
      {
        heading: "2. Workspace Ownership, Security & Acceptable Use",
        paragraphs: [
          "You retain 100% ownership of all invoices, customer lists, stock figures, expenses, and HR records stored in your workspace. You agree not to upload unlawful files, bypass role permissions, or attempt cross-tenant access."
        ]
      },
      {
        heading: "3. Plan Status & Transparent Pricing",
        paragraphs: [
          "Online payment gateway billing is not yet active in this release \u2014 no subscription charges or automated card debits are processed through the app. Any future commercial billing activation will be notified transparently ahead of time with 15% SA VAT clearly stated and zero hidden cancellation fees."
        ]
      },
      {
        heading: "4. Offline Queue & Data Continuity",
        paragraphs: [
          'During load-shedding or network loss, offline mutations are persisted locally in your browser under a per-user queue with idempotency keys until re-synced sequentially via "Sync Now". Clearing browser site data or signing out clears local unsynced entries \u2014 always sync when connectivity returns and retain CSV/PDF/JSON backups.',
          "Nothing in the VAT Summary Report replaces professional accounting advice or official SARS eFiling VAT201 submissions."
        ]
      },
      {
        heading: "5. Governing Law",
        paragraphs: [
          "These Terms are governed by the laws of the Republic of South Africa, including the Electronic Communications and Transactions Act (ECTA), POPIA, and the Consumer Protection Act (CPA)."
        ]
      }
    ]
  },
  refund: {
    key: "refund",
    title: "Refund & Cancellation Policy",
    subtitle: "Transparent billing status and CPA-aligned principles.",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "1. Current Release \u2014 No Automated Charges Active",
        paragraphs: [
          "Self-serve online subscription billing (PayFast / card billing) is not yet enabled in CentricLabs SME Suite. Selecting a workspace plan tier records your tier preference only; no bank account or card is billed through the platform."
        ]
      },
      {
        heading: "2. Future Paid Plan Commitments & 14-Day Cooling-Off",
        paragraphs: [
          `When commercial billing activates, any paid plan will carry zero setup fees, zero cancellation penalties, and a 14-calendar-day full refund guarantee under ECTA Section 44. For any commercial or EFT queries, contact ${PLATFORM_BUSINESS_DETAILS.contactEmail} or call ${PLATFORM_BUSINESS_DETAILS.phone}.`
        ]
      }
    ]
  },
  cookies: {
    key: "cookies",
    title: "Cookie & Browser Storage Policy",
    subtitle: "Exact technical inventory of cookies and browser storage used by CentricLabs SME Suite.",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "1. Strictly Necessary Authentication Cookie (Always Active)",
        paragraphs: [
          "cl_session (HttpOnly, HMAC-SHA256 Signed Cookie): strictly required to authenticate your session securely and isolate your tenant workspace. Tokens are NEVER exposed to JavaScript or stored in sessionStorage. Expires after 2 hours of inactivity, 8 hours absolute lifetime, or immediately on Sign Out."
        ]
      },
      {
        heading: "2. Consent & Offline Queue Local Storage",
        paragraphs: [
          "cl_cookie_consent (Local Storage): remembers your cookie banner decision (essential-only vs optional preferences) and timestamp.",
          "cl_offline_queue_<userId> (Local Storage): stores unsynced actions created while offline so they survive browser refreshes until you sync. Automatically cleared when you sign out."
        ]
      },
      {
        heading: "3. Zero Advertising, Analytics, or Cross-Site Trackers",
        paragraphs: [
          "CentricLabs loads no Google Analytics, Meta Pixels, external font CDNs, Hotjar, or behavioural advertising trackers."
        ]
      }
    ]
  },
  licenses: {
    key: "licenses",
    title: "Third-Party SDK Audit & Asset Licenses",
    subtitle: "Verified dependency audit and licensing attribution for self-hosted fonts, icons, and brand imagery.",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "1. Third-Party SDK Audit Summary",
        paragraphs: [
          "We audited all runtime packages and HTML assets. Unused libraries and external Google Fonts CDN links were removed. Fonts are self-hosted via @fontsource packages so zero external network calls are made on page load."
        ]
      },
      {
        heading: "2. Font & Image Licensing",
        paragraphs: [
          "Plus Jakarta Sans, DM Sans, and JetBrains Mono are licensed under SIL Open Font License 1.1 (OFL-1.1). Icons use Lucide (ISC License). CentricLabs SVG marks are proprietary assets owned by Ngomane Investment Group (Pty) Ltd."
        ]
      }
    ]
  },
  business: {
    key: "business",
    title: "Operator & Business Details",
    subtitle: "Official statutory disclosures for CentricLabs SME Suite (ECTA Section 43).",
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: "Operator Identity",
        paragraphs: [
          `Legal Entity: ${PLATFORM_BUSINESS_DETAILS.legalEntity}`,
          `Company Registration: ${PLATFORM_BUSINESS_DETAILS.registrationNumber}`,
          `Trading As: ${PLATFORM_BUSINESS_DETAILS.tradingAs}`,
          `Physical Address: ${PLATFORM_BUSINESS_DETAILS.address}`,
          `Business Phone: ${PLATFORM_BUSINESS_DETAILS.phone}`,
          `Business Email & Information Officer: ${PLATFORM_BUSINESS_DETAILS.contactEmail}`,
          `Information Officer Status: ${PLATFORM_BUSINESS_DETAILS.informationOfficerStatus}`,
          `Governing Jurisdiction: ${PLATFORM_BUSINESS_DETAILS.jurisdiction}`
        ]
      }
    ]
  }
};

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var EXPENSE_CATEGORIES = ["Rent", "Stock", "Fuel", "Data", "Salaries", "Marketing"];
var LEAVE_TYPES = ["Annual", "Sick", "Family Responsibility"];
var PAYMENT_METHODS = ["Cash", "EFT", "Card", "SnapScan", "Yoco", "PayFast"];
var HR_DOC_TYPES = ["ID Copy", "Employment Contract", "Payslip"];
var UPLOAD_PURPOSES = ["hr-doc", "receipt", "product-photo", "logo"];
var ROLES = ["owner", "staff", "accountant"];
var PLANS = ["starter", "growth", "pro"];
function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || "unknown";
}
function toAuthUser(u) {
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
    consent: u.consent
  };
}
function getAllowedOrigins() {
  const isProd = process.env.NODE_ENV === "production";
  const set = /* @__PURE__ */ new Set();
  const addUrlOrigin = (raw) => {
    if (!raw) return;
    for (const part of raw.split(",")) {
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
    set.add("http://localhost:5173");
    set.add("http://127.0.0.1:5173");
  }
  return set;
}
function isAiStudioHost(req) {
  const xfHost = String(req.headers["x-forwarded-host"] || "").toLowerCase();
  const host = String(req.headers.host || "").toLowerCase();
  const origin = String(req.headers.origin || "").toLowerCase();
  return /^ais-(?:dev|pre)-/.test(xfHost) || xfHost.endsWith(".run.app") || /^ais-(?:dev|pre)-/.test(host) || host.endsWith(".run.app") || /^https:\/\/ais-(?:dev|pre)-/.test(origin);
}
function buildFrameAncestors(req) {
  const isProd = process.env.NODE_ENV === "production";
  const parts = ["'self'"];
  const raw = (process.env.FRAME_ANCESTORS || "").trim();
  const aiStudio = isAiStudioHost(req);
  if (raw && !(aiStudio && raw === "'self'")) {
    for (const item of raw.split(/[\s,]+/)) {
      const cleaned = item.trim();
      if (cleaned && cleaned !== "*" && !cleaned.includes("*.*.")) {
        parts.push(cleaned);
      }
    }
  } else if (!isProd || aiStudio) {
    parts.push("https://*.ai.studio", "https://aistudio.google.com", "https://*.google.com");
  }
  return Array.from(new Set(parts)).join(" ");
}
function formatSeqNumber(prefix, fallbackPrefix, num) {
  const clean = (prefix || fallbackPrefix).replace(/[^A-Za-z0-9-]/g, "").toUpperCase() || fallbackPrefix;
  return `${clean}-${String(num).padStart(3, "0")}`;
}
function createApp() {
  const isProd = process.env.NODE_ENV === "production";
  const app2 = express();
  const trustHops = Math.max(0, Number(process.env.TRUST_PROXY_HOPS ?? 1) || 0);
  app2.set("trust proxy", trustHops);
  app2.disable("x-powered-by");
  app2.use(compression());
  app2.use((req, res, next) => {
    const incomingId = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : "";
    const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto3.randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    const start = Date.now();
    res.on("finish", () => {
      if (req.path.startsWith("/api") && process.env.NODE_ENV !== "test" && process.env.VITEST !== "true") {
        const ms = Date.now() - start;
        console.info(`[${requestId}] ${req.method} ${req.path} -> ${res.statusCode} (${ms}ms)`);
      }
    });
    next();
  });
  app2.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (isProd) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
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
      `frame-ancestors ${frameAncestors}`
    ].join("; ");
    res.setHeader("Content-Security-Policy", csp);
    if (req.path.startsWith("/api")) {
      res.setHeader("Cache-Control", "no-store, private");
      res.setHeader("Pragma", "no-cache");
    } else if (req.path.startsWith("/assets/backgrounds/") || req.path === "/logo.svg") {
      res.setHeader("Cache-Control", "public, max-age=86400");
    }
    next();
  });
  const uploadJsonParser = express.json({ limit: "3.5mb" });
  const defaultJsonParser = express.json({ limit: "100kb" });
  app2.use((req, res, next) => {
    if (req.path === "/api/uploads") {
      uploadJsonParser(req, res, next);
    } else {
      defaultJsonParser(req, res, next);
    }
  });
  app2.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      req.body = scrubObject(req.body);
    }
    next();
  });
  app2.use("/api", (req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
      return next();
    }
    const secFetchSite = req.headers["sec-fetch-site"];
    if (secFetchSite === "cross-site") {
      res.status(403).json({ error: "Forbidden: cross-site request rejected." });
      return;
    }
    const allowed = getAllowedOrigins();
    const originHeader = req.headers.origin;
    if (typeof originHeader === "string" && originHeader.trim()) {
      const trimmedOrigin = originHeader.trim();
      if (allowed.has(trimmedOrigin) || secFetchSite === "same-origin" || /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(trimmedOrigin)) {
        return next();
      }
      res.status(403).json({ error: "Forbidden: untrusted request origin." });
      return;
    }
    if (secFetchSite === "same-origin") {
      return next();
    }
    res.status(403).json({ error: "Forbidden: missing or cross-site origin verification." });
  });
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1e3,
    maxRequests: 25,
    keyPrefix: "login",
    secondaryExtractor: (req) => String(req.body?.email || ""),
    secondaryMaxRequests: 8,
    exponentialLockout: true
  });
  const signupTeamLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1e3,
    maxRequests: 10,
    keyPrefix: "signup-team"
  });
  const forgotPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1e3,
    maxRequests: 6,
    keyPrefix: "forgot-pw",
    secondaryExtractor: (req) => String(req.body?.email || ""),
    secondaryMaxRequests: 4
  });
  const apiLimiter = createRateLimiter({
    windowMs: 60 * 1e3,
    maxRequests: 240,
    keyPrefix: "api"
  });
  app2.use("/api", apiLimiter);
  const requireAuth = (req, res, next) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      res.status(401).json({ error: "Authentication required. Please sign in." });
      return;
    }
    const session = verifySessionToken(token);
    if (!session) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: "Your session has expired due to timeout. Please sign in again." });
      return;
    }
    const dbUser = findUserById(session.userId);
    if (!dbUser || !dbUser.active || dbUser.tenantId !== session.tenantId || (dbUser.tokenVersion || 1) !== session.tokenVersion) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: "Session invalidated. Please sign in again." });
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
      lastActivity: session.lastActivity
    };
    const nowSec = Math.floor(Date.now() / 1e3);
    if (nowSec - session.lastActivity >= 300) {
      const refreshed = signSessionToken(
        {
          userId: dbUser.id,
          tenantId: dbUser.tenantId,
          role: dbUser.role,
          email: dbUser.email,
          name: dbUser.name,
          title: dbUser.title,
          tokenVersion: dbUser.tokenVersion
        },
        session.iat
      );
      setSessionCookie(req, res, refreshed);
    }
    next();
  };
  function checkIdempotency(req, res) {
    const rawKey = req.headers["x-idempotency-key"];
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (!key || !req.auth) return null;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return null;
    const hit = getIdempotentResponse(req.auth.tenantId, req.method, req.path, key);
    if (hit) {
      res.status(hit.statusCode).json(hit.body);
      return "__REPLAYED__";
    }
    return key;
  }
  function sendWithIdempotency(req, res, idemKey, statusCode, body) {
    if (idemKey && idemKey !== "__REPLAYED__" && req.auth && statusCode >= 200 && statusCode < 500) {
      saveIdempotentResponse(req.auth.tenantId, req.method, req.path, idemKey, statusCode, body);
    }
    res.status(statusCode).json(body);
  }
  app2.get("/healthz", (_req, res) => {
    res.status(200).json({ ok: true, status: "healthy", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  });
  app2.get("/api/meta", (_req, res) => {
    res.json({
      demo: process.env.SEED_DEMO === "true",
      mailConfigured: mailer.isConfigured(),
      policyVersion: POLICY_VERSION,
      encryptionAtRest: isEncryptionAtRestEnabled()
    });
  });
  app2.get("/api/auth/me", requireAuth, (req, res) => {
    const user = findUserById(req.auth.userId);
    if (!user) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: "Account no longer exists." });
      return;
    }
    res.json({ user: toAuthUser(user) });
  });
  app2.post("/api/auth/login", loginLimiter, async (req, res) => {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const ip = getClientIp(req);
    if (!isValidEmail(email) || !password || password.length > 128) {
      res.status(400).json({ error: "Please enter a valid email address and password." });
      return;
    }
    const user = findUserByEmail(email);
    if (!user) {
      await verifyDummyPassword(password);
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: "auth.login_failed",
        entityType: "user",
        entityId: user.id,
        details: "Incorrect password attempt",
        ip
      });
      res.status(401).json({ error: "Invalid email or password." });
      return;
    }
    if (!user.active) {
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: "auth.login_blocked_inactive",
        entityType: "user",
        entityId: user.id,
        ip
      });
      res.status(403).json({ error: "Your account has been deactivated. Contact your workspace owner." });
      return;
    }
    if (mailer.isConfigured() && user.emailVerified === false) {
      res.status(403).json({
        error: "Please verify your email address before signing in. Check your inbox for the verification link."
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
      tokenVersion: user.tokenVersion || 1
    });
    setSessionCookie(req, res, token);
    appendAuditLog(user.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: "auth.login_success",
      entityType: "user",
      entityId: user.id,
      ip
    });
    res.json({ user: toAuthUser(user) });
  });
  app2.post("/api/auth/signup", signupTeamLimiter, async (req, res) => {
    const name = sanitizeText(req.body?.name, 100);
    const companyName = sanitizeText(req.body?.companyName, 140);
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const acceptedTerms = req.body?.acceptedTerms === true;
    const acceptedPrivacy = req.body?.acceptedPrivacy === true;
    const marketingOptIn = req.body?.marketingOptIn === true;
    if (!name || name.length < 2) {
      res.status(400).json({ error: "Please enter your full name." });
      return;
    }
    if (!companyName || companyName.length < 2) {
      res.status(400).json({ error: "Please enter your registered business or trading name." });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Please enter a valid work email address." });
      return;
    }
    if (rawPhone && !isValidSAPhone(rawPhone)) {
      res.status(400).json({ error: "Please enter a valid South African phone number (e.g. +27 82 555 0101)." });
      return;
    }
    const pwCheck = validatePasswordPolicy(password);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (!acceptedTerms || !acceptedPrivacy) {
      res.status(400).json({ error: "Please accept the Terms of Service and Privacy Policy to continue." });
      return;
    }
    if (findUserByEmail(email)) {
      res.status(409).json({
        error: "Unable to create workspace with that email address. Try signing in or using a different work email."
      });
      return;
    }
    const passwordHash = await hashPassword(password);
    const mailActive = mailer.isConfigured();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const ip = getClientIp(req);
    const ua = sanitizeText(req.headers["user-agent"] || "", 240);
    const user = createUserAccount({
      name,
      email,
      passwordHash,
      companyName,
      phone: rawPhone ? formatSAPhone(rawPhone) : "",
      emailVerified: !mailActive,
      consent: {
        acceptedTermsAt: now,
        acceptedPrivacyAt: now,
        policyVersion: POLICY_VERSION,
        marketingOptIn,
        ip,
        userAgent: ua
      }
    });
    appendAuditLog(user.tenantId, {
      actorUserId: user.id,
      actorEmail: user.email,
      actorName: user.name,
      action: "auth.workspace_created",
      entityType: "workspace",
      entityId: user.tenantId,
      ip
    });
    if (mailActive) {
      const verifyToken = createEmailVerificationToken(user.id);
      const baseUrl = (process.env.APP_URL || "").replace(/\/+$/, "") || `http://localhost:${PORT}`;
      const verifyUrl = `${baseUrl}/#/verify-email?token=${encodeURIComponent(verifyToken)}`;
      await mailer.sendMail({
        to: user.email,
        subject: "Verify your CentricLabs SME Suite email address",
        text: `Hi ${user.name},

Welcome to CentricLabs SME Suite.

Please verify your email address before signing in:
${verifyUrl}

This link expires in 24 hours.
`
      });
      res.status(201).json({
        requiresEmailVerification: true,
        message: "Workspace created. Please check your email for a verification link before signing in."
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
      tokenVersion: user.tokenVersion
    });
    setSessionCookie(req, res, token);
    res.status(201).json({ user: toAuthUser(user) });
  });
  app2.post("/api/auth/verify-email", async (req, res) => {
    const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!rawToken) {
      res.status(400).json({ error: "Verification token is required." });
      return;
    }
    const verifiedUser = consumeEmailVerificationToken(rawToken);
    if (!verifiedUser) {
      res.status(400).json({ error: "Verification link is invalid or has expired." });
      return;
    }
    appendAuditLog(verifiedUser.tenantId, {
      actorUserId: verifiedUser.id,
      actorEmail: verifiedUser.email,
      actorName: verifiedUser.name,
      action: "auth.email_verified",
      entityType: "user",
      entityId: verifiedUser.id,
      ip: getClientIp(req)
    });
    res.json({ ok: true, message: "Email address verified. You may now sign in." });
  });
  app2.post("/api/auth/logout", (req, res) => {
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
          action: "auth.logout",
          entityType: "user",
          entityId: session.userId,
          ip: getClientIp(req)
        });
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });
  app2.post("/api/auth/change-password", requireAuth, async (req, res) => {
    const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    const user = findUserById(req.auth.userId);
    if (!user) {
      res.status(401).json({ error: "Account not found." });
      return;
    }
    const currentOk = await verifyPassword(currentPassword, user.passwordHash);
    if (!currentOk) {
      res.status(401).json({ error: "Current password is incorrect." });
      return;
    }
    const pwCheck = validatePasswordPolicy(newPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: "New password must differ from your current password." });
      return;
    }
    const newHash = await hashPassword(newPassword);
    const updated = updateUserRecord(user.id, (u) => ({
      ...u,
      passwordHash: newHash,
      mustChangePassword: false,
      tokenVersion: (u.tokenVersion || 1) + 1
    }));
    if (!updated) {
      res.status(500).json({ error: "Could not update password." });
      return;
    }
    const freshToken = signSessionToken({
      userId: updated.id,
      tenantId: updated.tenantId,
      role: updated.role,
      email: updated.email,
      name: updated.name,
      title: updated.title,
      tokenVersion: updated.tokenVersion
    });
    setSessionCookie(req, res, freshToken);
    appendAuditLog(updated.tenantId, {
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorName: updated.name,
      action: "auth.password_changed",
      entityType: "user",
      entityId: updated.id,
      ip: getClientIp(req)
    });
    res.json({ ok: true, user: toAuthUser(updated) });
  });
  app2.post("/api/auth/forgot-password", forgotPasswordLimiter, async (req, res) => {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (!mailer.isConfigured()) {
      res.status(503).json({
        configured: false,
        error: "Automated email reset is not configured on this server. Contact your workspace owner to reset your password."
      });
      return;
    }
    const user = findUserByEmail(email);
    if (user && user.active) {
      const rawToken = createPasswordResetToken(user.id);
      const baseUrl = (process.env.APP_URL || "").replace(/\/+$/, "") || `http://localhost:${PORT}`;
      const resetUrl = `${baseUrl}/#/reset-password?token=${encodeURIComponent(rawToken)}`;
      await mailer.sendMail({
        to: user.email,
        subject: "CentricLabs SME Suite \u2014 Password Reset Request",
        text: `Hi ${user.name},

We received a request to reset your password.

Use this link within 1 hour to set a new password:
${resetUrl}

If you did not request this, you can safely ignore this email.
`
      });
      appendAuditLog(user.tenantId, {
        actorUserId: user.id,
        actorEmail: user.email,
        actorName: user.name,
        action: "auth.password_reset_requested",
        entityType: "user",
        entityId: user.id,
        ip: getClientIp(req)
      });
    }
    res.json({
      ok: true,
      configured: true,
      message: "If an active account matches that email, a reset link has been sent."
    });
  });
  app2.post("/api/auth/reset-password", async (req, res) => {
    const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
    if (!rawToken) {
      res.status(400).json({ error: "Reset token is required." });
      return;
    }
    const pwCheck = validatePasswordPolicy(newPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    const targetUser = consumePasswordResetToken(rawToken);
    if (!targetUser) {
      res.status(400).json({ error: "Password reset token is invalid or has expired." });
      return;
    }
    const newHash = await hashPassword(newPassword);
    updateUserRecord(targetUser.id, (u) => ({
      ...u,
      passwordHash: newHash,
      mustChangePassword: false,
      emailVerified: true,
      tokenVersion: (u.tokenVersion || 1) + 1
    }));
    appendAuditLog(targetUser.tenantId, {
      actorUserId: targetUser.id,
      actorEmail: targetUser.email,
      actorName: targetUser.name,
      action: "auth.password_reset_completed",
      entityType: "user",
      entityId: targetUser.id,
      ip: getClientIp(req)
    });
    res.json({ ok: true, message: "Password updated. Please sign in with your new password." });
  });
  app2.get("/api/workspace", requireAuth, (req, res) => {
    const ws = getTenantWorkspace(req.auth.tenantId);
    if (!ws) {
      res.status(404).json({ error: "Tenant workspace not found." });
      return;
    }
    res.json(serializeWorkspaceForRole(ws, req.auth));
  });
  app2.post("/api/uploads", requireAuth, (req, res) => {
    const purpose = req.body?.purpose;
    if (!isOneOf(purpose, UPLOAD_PURPOSES)) {
      res.status(400).json({ error: "Upload purpose must be one of: hr-doc, receipt, product-photo, logo." });
      return;
    }
    if (!canUploadForPurpose(req.auth.role, purpose)) {
      res.status(403).json({ error: `Your role is not permitted to upload files for "${purpose}".` });
      return;
    }
    const fileName = sanitizeText(req.body?.fileName, 140) || "document";
    const mimeType = sanitizeText(req.body?.mimeType, 80).toLowerCase();
    const dataBase64 = typeof req.body?.dataBase64 === "string" ? req.body.dataBase64 : "";
    const buffer = decodeAndValidateBase64(dataBase64);
    if (!buffer) {
      res.status(400).json({ error: "Invalid or oversized base64 payload (2 MB limit)." });
      return;
    }
    const check = validateUploadedFile(mimeType, buffer);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    cleanupOrphanedUploads(req.auth.tenantId);
    const saved = saveUploadedFile({
      tenantId: req.auth.tenantId,
      userId: req.auth.userId,
      purpose,
      mimeType,
      ext: check.ext,
      originalName: fileName,
      buffer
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
        sizeLabel: `${Math.max(1, Math.round(saved.record.sizeBytes / 1024))} KB`
      }
    });
  });
  app2.get("/api/uploads/:id", requireAuth, (req, res) => {
    const id = sanitizeText(req.params.id, 80);
    if (!/^upl-[0-9a-f-]{36}$/i.test(id)) {
      res.status(400).json({ error: "Invalid upload identifier." });
      return;
    }
    let found;
    try {
      found = getUploadForTenant(id, req.auth.tenantId);
    } catch {
      res.status(500).json({ error: "Encrypted file cannot be read." });
      return;
    }
    if (!found) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    if (!canAccessUploadPurpose(req.auth.role, found.record.purpose)) {
      res.status(403).json({ error: "You are not authorised to access this file." });
      return;
    }
    res.setHeader("Content-Type", found.record.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    const safeDownloadName = found.record.originalName.replace(/["\r\n]/g, "_");
    if (found.record.mimeType === "application/pdf" || !found.record.mimeType.startsWith("image/")) {
      res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
    } else {
      res.setHeader("Content-Disposition", `inline; filename="${safeDownloadName}"`);
    }
    res.send(found.buffer);
  });
  app2.post("/api/customers", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "customers", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const name = sanitizeText(req.body?.name, 100);
    const company = sanitizeText(req.body?.company, 140);
    const rawPhone = sanitizeText(req.body?.phone, 32);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const address = sanitizeText(req.body?.address, 260);
    const vatNumber = sanitizeText(req.body?.vatNumber, 20).replace(/\s+/g, "");
    const notes = sanitizeMultilineText(req.body?.notes, 500);
    if (!name) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Customer contact name is required." });
      return;
    }
    if (!rawPhone || !isValidSAPhone(rawPhone)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Please provide a valid South African phone number." });
      return;
    }
    if (email && !isValidEmail(email)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Invalid customer email address." });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "SA VAT numbers must be 10 digits starting with 4." });
      return;
    }
    const phone = formatSAPhone(rawPhone);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const warnings = [];
    if (ws) {
      const normalizedDigits = phone.replace(/\D/g, "");
      const dupPhone = ws.customers.find((c) => c.phone.replace(/\D/g, "") === normalizedDigits);
      const dupEmail = email ? ws.customers.find((c) => c.email.toLowerCase() === email) : void 0;
      if (dupEmail) warnings.push(`Another customer (${dupEmail.name}) already uses ${email}.`);
      if (dupPhone) warnings.push(`Another customer (${dupPhone.name}) already uses ${phone}.`);
    }
    const created = {
      id: `cus-${crypto3.randomUUID()}`,
      name,
      company,
      phone,
      email,
      address: address || void 0,
      vatNumber: vatNumber || void 0,
      notes,
      createdAt: getTodayISO()
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      customers: [created, ...curr.customers]
    }));
    sendWithIdempotency(req, res, idemKey, 201, { customer: created, warnings });
  });
  app2.put("/api/customers/:id", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "customers", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const existing = ws?.customers.find((c) => c.id === id);
    if (!existing) {
      res.status(404).json({ error: "Customer not found." });
      return;
    }
    const name = req.body?.name !== void 0 ? sanitizeText(req.body.name, 100) : existing.name;
    const company = req.body?.company !== void 0 ? sanitizeText(req.body.company, 140) : existing.company;
    const rawPhone = req.body?.phone !== void 0 ? sanitizeText(req.body.phone, 32) : existing.phone;
    const email = req.body?.email !== void 0 ? sanitizeText(req.body.email, 160).toLowerCase() : existing.email;
    const address = req.body?.address !== void 0 ? sanitizeText(req.body.address, 260) : existing.address || "";
    const vatNumber = req.body?.vatNumber !== void 0 ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, "") : existing.vatNumber || "";
    const notes = req.body?.notes !== void 0 ? sanitizeMultilineText(req.body.notes, 500) : existing.notes;
    if (!name) {
      res.status(400).json({ error: "Customer contact name is required." });
      return;
    }
    if (!rawPhone || !isValidSAPhone(rawPhone)) {
      res.status(400).json({ error: "Please provide a valid South African phone number." });
      return;
    }
    if (email && !isValidEmail(email)) {
      res.status(400).json({ error: "Invalid customer email address." });
      return;
    }
    if (vatNumber && !isValidSAVatNumber(vatNumber)) {
      res.status(400).json({ error: "SA VAT numbers must be 10 digits starting with 4." });
      return;
    }
    const updated = {
      ...existing,
      name,
      company,
      phone: formatSAPhone(rawPhone),
      email,
      address: address || void 0,
      vatNumber: vatNumber || void 0,
      notes
    };
    const warnings = [];
    if (ws) {
      const normalizedDigits = updated.phone.replace(/\D/g, "");
      const dupPhone = ws.customers.find(
        (c) => c.id !== id && c.phone.replace(/\D/g, "") === normalizedDigits
      );
      const dupEmail = email ? ws.customers.find((c) => c.id !== id && c.email.toLowerCase() === email) : void 0;
      if (dupEmail) warnings.push(`Another customer (${dupEmail.name}) already uses ${email}.`);
      if (dupPhone) warnings.push(`Another customer (${dupPhone.name}) already uses ${updated.phone}.`);
    }
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      customers: curr.customers.map((c) => c.id === id ? updated : c)
    }));
    res.json({ customer: updated, warnings });
  });
  app2.post("/api/products", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "products", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const name = sanitizeText(req.body?.name, 140);
    const category = sanitizeText(req.body?.category, 80) || "General";
    const price = parseBoundedNumber(req.body?.price, 0, 1e7);
    const cost = parseBoundedNumber(req.body?.cost, 0, 1e7);
    const quantity = parseBoundedNumber(req.body?.quantity, 0, 1e6);
    const lowStockLevel = parseBoundedNumber(req.body?.lowStockLevel, 0, 1e5);
    const isService = Boolean(req.body?.isService);
    const rawBarcode = sanitizeText(req.body?.barcode, 20);
    const photoUrl = validateUploadReference(req.body?.photoUrl, req.auth.tenantId, "product-photo");
    if (!name || price === null || cost === null || quantity === null || lowStockLevel === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Valid product details and numeric values are required." });
      return;
    }
    if (rawBarcode && !isValidEAN13(rawBarcode)) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: "Barcode must be a valid 13-digit EAN-13 number (check digit failed), or leave blank."
      });
      return;
    }
    let createdProduct;
    updateTenantWorkspace(req.auth.tenantId, (curr) => {
      let maxNum = 0;
      for (const p of curr.products) {
        const m = /^SKU-(\d+)$/i.exec(p.sku);
        if (m?.[1]) maxNum = Math.max(maxNum, Number(m[1]));
      }
      const nextNum = Math.max(curr.products.length + 1, maxNum + 1);
      const sku = sanitizeText(req.body?.sku, 40) || `SKU-${String(nextNum).padStart(4, "0")}`;
      createdProduct = {
        id: `prd-${crypto3.randomUUID()}`,
        sku,
        barcode: rawBarcode,
        name,
        category,
        price: roundMoney(price),
        cost: roundMoney(cost),
        quantity: isService ? 99 : Math.round(quantity * 1e3) / 1e3,
        lowStockLevel: isService ? 0 : Math.round(lowStockLevel),
        isService,
        photoUrl
      };
      const initialMovement = !isService && createdProduct.quantity > 0 ? {
        id: `mov-${crypto3.randomUUID()}`,
        productId: createdProduct.id,
        productName: createdProduct.name,
        type: "in",
        quantityChange: createdProduct.quantity,
        reason: "Initial opening stock",
        date: getTodayISO(),
        recordedBy: req.auth.name
      } : null;
      return {
        ...curr,
        products: [createdProduct, ...curr.products],
        stockMovements: initialMovement ? [initialMovement, ...curr.stockMovements] : curr.stockMovements
      };
    });
    sendWithIdempotency(req, res, idemKey, 201, { product: createdProduct });
  });
  app2.post("/api/products/:id/adjust", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "stock_adjust", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const productId = sanitizeText(req.params.id, 80);
    const rawDelta = parseBoundedNumber(req.body?.delta, -1e5, 1e5);
    const type = req.body?.type;
    const reason = sanitizeText(req.body?.reason, 180) || "Manual stock adjustment";
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth.role, "backorder", "create");
    if (rawDelta === null || rawDelta === 0 || !isOneOf(type, ["in", "out", "adjustment"])) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Invalid stock adjustment payload." });
      return;
    }
    const signedDelta = type === "out" ? -Math.abs(rawDelta) : type === "in" ? Math.abs(rawDelta) : rawDelta;
    const ws = getTenantWorkspace(req.auth.tenantId);
    const product = ws?.products.find((p) => p.id === productId);
    if (!product) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Product not found." });
      return;
    }
    if (product.isService) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Service items do not track physical stock." });
      return;
    }
    const nextQty = Math.round((product.quantity + signedDelta) * 1e3) / 1e3;
    if (nextQty < 0 && !allowBackorder) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Insufficient stock for "${product.name}". Available: ${product.quantity}, attempted change: ${signedDelta}.`
      });
      return;
    }
    const movement = {
      id: `mov-${crypto3.randomUUID()}`,
      productId: product.id,
      productName: product.name,
      type,
      quantityChange: signedDelta,
      reason,
      date: getTodayISO(),
      recordedBy: req.auth.name
    };
    let updatedProduct;
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      products: curr.products.map((p) => {
        if (p.id !== productId) return p;
        updatedProduct = { ...p, quantity: nextQty };
        return updatedProduct;
      }),
      stockMovements: [movement, ...curr.stockMovements]
    }));
    sendWithIdempotency(req, res, idemKey, 200, { ok: true, product: updatedProduct, movement });
  });
  function resolveDocumentLines(ws, rawItems, role, docDiscountPct) {
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 100) {
      return { ok: false, status: 400, error: "Document must contain between 1 and 100 line items." };
    }
    const policy = getPriceOverridePolicy(role);
    if (docDiscountPct > policy.maxDocumentDiscountPercent) {
      return {
        ok: false,
        status: 403,
        error: `Your role allows a maximum document discount of ${policy.maxDocumentDiscountPercent}%.`
      };
    }
    const items = [];
    const priceOverrides = [];
    for (const raw of rawItems) {
      const item = raw;
      const productId = typeof item.productId === "string" && item.productId.trim() ? item.productId.trim() : void 0;
      const qty = parseBoundedNumber(item.quantity, 1e-3, 1e5);
      const lineDiscount = item.discountPercent !== void 0 ? parseBoundedNumber(item.discountPercent, 0, 100) : 0;
      if (qty === null || lineDiscount === null) {
        return { ok: false, status: 400, error: "Each line item requires a positive quantity and valid discount." };
      }
      if (lineDiscount > policy.maxLineDiscountPercent) {
        return {
          ok: false,
          status: 403,
          error: `Your role allows a maximum line discount of ${policy.maxLineDiscountPercent}%.`
        };
      }
      if (productId) {
        const prod = ws.products.find((p) => p.id === productId);
        if (!prod) {
          return { ok: false, status: 400, error: `Referenced product (${productId}) does not exist.` };
        }
        const requestedPrice = item.unitPrice !== void 0 ? parseBoundedNumber(item.unitPrice, 0, 1e7) : prod.price;
        if (requestedPrice === null) {
          return { ok: false, status: 400, error: "Invalid unit price on line item." };
        }
        const finalPrice = roundMoney(requestedPrice);
        if (finalPrice !== prod.price) {
          if (!policy.canOverrideUnitPrice) {
            return {
              ok: false,
              status: 403,
              error: `Your role cannot override catalog unit prices (${prod.name}). Use line discounts up to ${policy.maxLineDiscountPercent}%.`
            };
          }
          priceOverrides.push(`${prod.name}: ${prod.price} -> ${finalPrice}`);
        }
        const desc = sanitizeText(item.description, 220) || prod.name;
        items.push({
          id: `li-${crypto3.randomUUID()}`,
          productId: prod.id,
          description: desc,
          quantity: Math.round(qty * 1e3) / 1e3,
          unitPrice: finalPrice,
          costPrice: prod.cost,
          discountPercent: lineDiscount > 0 ? roundMoney(lineDiscount) : void 0
        });
      } else {
        const desc = sanitizeText(item.description, 220);
        const unitPrice = parseBoundedNumber(item.unitPrice, 0, 1e7);
        const rawCost = item.costPrice !== void 0 ? parseBoundedNumber(item.costPrice, 0, 1e7) : 0;
        if (!desc || unitPrice === null || rawCost === null) {
          return { ok: false, status: 400, error: "Custom line items require a description and unit price." };
        }
        items.push({
          id: `li-${crypto3.randomUUID()}`,
          description: desc,
          quantity: Math.round(qty * 1e3) / 1e3,
          unitPrice: roundMoney(unitPrice),
          costPrice: role === "owner" ? roundMoney(rawCost) : 0,
          discountPercent: lineDiscount > 0 ? roundMoney(lineDiscount) : void 0
        });
      }
    }
    return { ok: true, items, priceOverrides };
  }
  function validateStockAndDeduct(ws, items, docNumber, actorName, allowBackorder) {
    const neededByProduct = /* @__PURE__ */ new Map();
    for (const li of items) {
      if (!li.productId) continue;
      neededByProduct.set(li.productId, (neededByProduct.get(li.productId) || 0) + li.quantity);
    }
    const shortItems = [];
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
        error: `Insufficient stock for: ${shortItems.join("; ")}. Enable Backorder override or adjust stock first.`
      };
    }
    const today = getTodayISO();
    const movements = [];
    const nextProducts = ws.products.map((prod) => {
      const needed = neededByProduct.get(prod.id);
      if (!needed || prod.isService) return prod;
      const newQty = Math.round((prod.quantity - needed) * 1e3) / 1e3;
      movements.push({
        id: `mov-${crypto3.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: "out",
        quantityChange: -needed,
        reason: `Invoiced Sale (${docNumber})`,
        date: today,
        recordedBy: actorName
      });
      return { ...prod, quantity: newQty };
    });
    return { ok: true, nextProducts, movements };
  }
  function validateSarsCompliance(ws, params) {
    if (params.vatEnabled && !isSupplierTaxInvoiceEligible(ws.settings, true)) {
      return {
        ok: false,
        status: 400,
        error: "VAT cannot be charged until a valid 10-digit SA VAT number (starting with 4) is saved in Settings."
      };
    }
    if (params.type === "invoice" && params.status === "Sent") {
      if (!isWorkspaceOnboardingReady(ws.settings)) {
        return {
          ok: false,
          status: 400,
          error: "Complete your business onboarding (Company Name, Address, and EFT Banking Details in Settings) before sending invoices."
        };
      }
      if (params.vatEnabled) {
        const totals = calcDocumentTotals({
          items: params.items,
          vatEnabled: true,
          discountPercent: params.discountPercent
        });
        if (totals.total >= 5e3) {
          if (!params.customer.address || !params.customer.vatNumber || !isValidSAVatNumber(params.customer.vatNumber)) {
            return {
              ok: false,
              status: 400,
              error: "SARS requires recipient physical address and valid 10-digit VAT number on Tax Invoices of R 5 000 or more."
            };
          }
        }
      }
    }
    return { ok: true };
  }
  app2.post("/api/documents", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "documents", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const docType = req.body?.type;
    if (!isOneOf(docType, ["quote", "invoice"])) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Document type must be quote or invoice." });
      return;
    }
    const requestedStatus = req.body?.status === "Draft" ? "Draft" : "Sent";
    const customerId = sanitizeText(req.body?.customerId, 80);
    const issueDate = req.body?.issueDate;
    const dueDate = req.body?.dueDate;
    const discountPercent = req.body?.discountPercent !== void 0 ? parseBoundedNumber(req.body.discountPercent, 0, 100) : 0;
    const vatEnabled = Boolean(req.body?.vatEnabled);
    const notes = sanitizeMultilineText(req.body?.notes, 1e3);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth.role, "backorder", "create");
    if (!isValidCalendarISODate(issueDate) || !isValidCalendarISODate(dueDate)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Issue date and due date must be valid calendar dates." });
      return;
    }
    if (dueDate < issueDate) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Due / valid-until date cannot precede the issue date." });
      return;
    }
    if (discountPercent === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Invalid document discount percentage." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    if (!ws) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Workspace not found." });
      return;
    }
    const customer = ws.customers.find((c) => c.id === customerId);
    if (!customer) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Selected customer does not exist." });
      return;
    }
    const lineRes = resolveDocumentLines(ws, req.body?.items, req.auth.role, discountPercent);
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
      customer
    });
    if (!sarsCheck.ok) {
      sendWithIdempotency(req, res, idemKey, sarsCheck.status, { error: sarsCheck.error });
      return;
    }
    const nextSeqNum = docType === "invoice" ? Math.max(ws.settings.nextInvoiceNumber || ws.documents.filter((d) => d.type === "invoice").length + 1, 1) : Math.max(ws.settings.nextQuoteNumber || ws.documents.filter((d) => d.type === "quote").length + 1, 1);
    const number = docType === "invoice" ? formatSeqNumber(ws.settings.invoicePrefix, "INV", nextSeqNum) : formatSeqNumber(ws.settings.quotePrefix, "QUO", nextSeqNum);
    let nextProducts = ws.products;
    let newMovements = [];
    if (docType === "invoice" && requestedStatus === "Sent") {
      const stockRes = validateStockAndDeduct(ws, lineRes.items, number, req.auth.name, allowBackorder);
      if (!stockRes.ok) {
        sendWithIdempotency(req, res, idemKey, stockRes.status, { error: stockRes.error });
        return;
      }
      nextProducts = stockRes.nextProducts;
      newMovements = stockRes.movements;
    }
    const newDoc = {
      id: `doc-${crypto3.randomUUID()}`,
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
      notes: notes || void 0
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: [newDoc, ...curr.documents],
      products: nextProducts,
      stockMovements: [...newMovements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextInvoiceNumber: docType === "invoice" ? nextSeqNum + 1 : curr.settings.nextInvoiceNumber,
        nextQuoteNumber: docType === "quote" ? nextSeqNum + 1 : curr.settings.nextQuoteNumber
      }
    }));
    if (lineRes.priceOverrides.length > 0) {
      appendAuditLog(req.auth.tenantId, {
        actorUserId: req.auth.userId,
        actorEmail: req.auth.email,
        actorName: req.auth.name,
        action: "document.price_override",
        entityType: "document",
        entityId: newDoc.id,
        details: `${newDoc.number}: ${lineRes.priceOverrides.join("; ")}`,
        ip: getClientIp(req)
      });
    }
    const derived = { ...newDoc, status: deriveDocumentStatus(newDoc, getTodayISO()) };
    sendWithIdempotency(req, res, idemKey, 201, { document: derived });
  });
  app2.patch("/api/documents/:id", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "documents", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const doc = ws?.documents.find((d) => d.id === id);
    if (!ws || !doc) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    if (doc.status !== "Draft") {
      res.status(409).json({ error: "Only Draft documents can be edited. Void or issue a Credit Note for sent invoices." });
      return;
    }
    const customerId = req.body?.customerId ? sanitizeText(req.body.customerId, 80) : doc.customerId;
    const customer = ws.customers.find((c) => c.id === customerId);
    if (!customer) {
      res.status(404).json({ error: "Selected customer does not exist." });
      return;
    }
    const issueDate = req.body?.issueDate ?? doc.issueDate;
    const dueDate = req.body?.dueDate ?? doc.dueDate;
    const discountPercent = req.body?.discountPercent !== void 0 ? parseBoundedNumber(req.body.discountPercent, 0, 100) : doc.discountPercent;
    const vatEnabled = req.body?.vatEnabled !== void 0 ? Boolean(req.body.vatEnabled) : doc.vatEnabled;
    const notes = req.body?.notes !== void 0 ? sanitizeMultilineText(req.body.notes, 1e3) : doc.notes || "";
    if (!isValidCalendarISODate(issueDate) || !isValidCalendarISODate(dueDate) || dueDate < issueDate || discountPercent === null) {
      res.status(400).json({ error: "Valid dates and discount percentage are required." });
      return;
    }
    const lineRes = resolveDocumentLines(ws, req.body?.items ?? doc.items, req.auth.role, discountPercent);
    if (!lineRes.ok) {
      res.status(lineRes.status).json({ error: lineRes.error });
      return;
    }
    const sarsCheck = validateSarsCompliance(ws, {
      type: doc.type === "quote" ? "quote" : "invoice",
      status: "Draft",
      vatEnabled,
      items: lineRes.items,
      discountPercent,
      customer
    });
    if (!sarsCheck.ok) {
      res.status(sarsCheck.status).json({ error: sarsCheck.error });
      return;
    }
    const updatedDoc = {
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
      notes: notes || void 0
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => d.id === id ? updatedDoc : d)
    }));
    res.json({ document: { ...updatedDoc, status: deriveDocumentStatus(updatedDoc, getTodayISO()) } });
  });
  app2.post("/api/documents/:id/send", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "documents", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth.role, "backorder", "create");
    const ws = getTenantWorkspace(req.auth.tenantId);
    const doc = ws?.documents.find((d) => d.id === id);
    if (!ws || !doc) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    if (doc.status !== "Draft") {
      res.status(409).json({ error: `Document ${doc.number} is already ${doc.status}.` });
      return;
    }
    const customer = ws.customers.find((c) => c.id === doc.customerId) || {
      id: doc.customerId,
      name: doc.customerName,
      company: doc.customerCompany,
      phone: doc.customerPhone,
      email: "",
      address: doc.customerAddress,
      vatNumber: doc.customerVatNumber,
      notes: "",
      createdAt: doc.issueDate
    };
    const sarsCheck = validateSarsCompliance(ws, {
      type: doc.type === "quote" ? "quote" : "invoice",
      status: "Sent",
      vatEnabled: doc.vatEnabled,
      items: doc.items,
      discountPercent: doc.discountPercent,
      customer
    });
    if (!sarsCheck.ok) {
      res.status(sarsCheck.status).json({ error: sarsCheck.error });
      return;
    }
    let nextProducts = ws.products;
    let newMovements = [];
    if (doc.type === "invoice") {
      const stockRes = validateStockAndDeduct(ws, doc.items, doc.number, req.auth.name, allowBackorder);
      if (!stockRes.ok) {
        res.status(stockRes.status).json({ error: stockRes.error });
        return;
      }
      nextProducts = stockRes.nextProducts;
      newMovements = stockRes.movements;
    }
    const updatedDoc = { ...doc, status: "Sent" };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => d.id === id ? updatedDoc : d),
      products: nextProducts,
      stockMovements: [...newMovements, ...curr.stockMovements]
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "document.sent",
      entityType: "document",
      entityId: doc.id,
      details: doc.number,
      ip: getClientIp(req)
    });
    res.json({ document: { ...updatedDoc, status: deriveDocumentStatus(updatedDoc, getTodayISO()) } });
  });
  app2.post("/api/documents/:id/convert", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "documents", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const quoteId = sanitizeText(req.params.id, 80);
    const confirmExpired = req.body?.confirmExpired === true;
    const allowBackorder = req.body?.allowBackorder === true && canPerform(req.auth.role, "backorder", "create");
    const ws = getTenantWorkspace(req.auth.tenantId);
    const quote = ws?.documents.find((d) => d.id === quoteId && d.type === "quote");
    if (!ws || !quote) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Quote not found." });
      return;
    }
    const derivedQuoteStatus = deriveDocumentStatus(quote, getTodayISO());
    if (derivedQuoteStatus === "Draft") {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: "Draft quotes must be sent before they can be converted into an invoice."
      });
      return;
    }
    if (derivedQuoteStatus === "Converted") {
      sendWithIdempotency(req, res, idemKey, 409, { error: "This quote has already been converted." });
      return;
    }
    if (derivedQuoteStatus === "Voided") {
      sendWithIdempotency(req, res, idemKey, 409, { error: "Voided quotes cannot be converted." });
      return;
    }
    if (derivedQuoteStatus === "Expired" && !confirmExpired) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: "This quote has expired. Confirm conversion explicitly to issue an invoice.",
        requiresExpiredConfirm: true
      });
      return;
    }
    const customer = ws.customers.find((c) => c.id === quote.customerId) || {
      id: quote.customerId,
      name: quote.customerName,
      company: quote.customerCompany,
      phone: quote.customerPhone,
      email: "",
      address: quote.customerAddress,
      vatNumber: quote.customerVatNumber,
      notes: "",
      createdAt: quote.issueDate
    };
    const sarsCheck = validateSarsCompliance(ws, {
      type: "invoice",
      status: "Sent",
      vatEnabled: quote.vatEnabled,
      items: quote.items,
      discountPercent: quote.discountPercent,
      customer
    });
    if (!sarsCheck.ok) {
      sendWithIdempotency(req, res, idemKey, sarsCheck.status, { error: sarsCheck.error });
      return;
    }
    const nextSeqNum = Math.max(
      ws.settings.nextInvoiceNumber || ws.documents.filter((d) => d.type === "invoice").length + 1,
      1
    );
    const invNumber = formatSeqNumber(ws.settings.invoicePrefix, "INV", nextSeqNum);
    const stockRes = validateStockAndDeduct(ws, quote.items, invNumber, req.auth.name, allowBackorder);
    if (!stockRes.ok) {
      sendWithIdempotency(req, res, idemKey, stockRes.status, { error: stockRes.error });
      return;
    }
    const today = getTodayISO();
    const newInvoice = {
      ...quote,
      id: `doc-${crypto3.randomUUID()}`,
      type: "invoice",
      number: invNumber,
      issueDate: today,
      dueDate: addDaysToISO(today, 14),
      status: "Sent",
      payments: [],
      convertedFromQuoteId: quote.id
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: [newInvoice, ...curr.documents.map((d) => d.id === quoteId ? { ...d, status: "Converted" } : d)],
      products: stockRes.nextProducts,
      stockMovements: [...stockRes.movements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextInvoiceNumber: nextSeqNum + 1
      }
    }));
    sendWithIdempotency(req, res, idemKey, 201, { invoice: newInvoice });
  });
  app2.post("/api/documents/:id/pay", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "payments", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const docId = sanitizeText(req.params.id, 80);
    const method = req.body?.method;
    const reference = sanitizeText(req.body?.reference, 80);
    if (!isOneOf(method, PAYMENT_METHODS)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Invalid payment method." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    const doc = ws?.documents.find((d) => d.id === docId && d.type === "invoice");
    if (!ws || !doc) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Invoice not found." });
      return;
    }
    const currentStatus = deriveDocumentStatus(doc, getTodayISO());
    if (!["Sent", "Overdue", "Partially Paid"].includes(currentStatus)) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Payments cannot be recorded on an invoice with status "${currentStatus}".`
      });
      return;
    }
    const balance = getDocumentBalance(doc);
    if (balance.balanceDue <= 0) {
      sendWithIdempotency(req, res, idemKey, 409, { error: "Invoice is already settled in full." });
      return;
    }
    const requestedAmount = req.body?.amount !== void 0 ? parseBoundedNumber(req.body.amount, 0.01, balance.balanceDue) : balance.balanceDue;
    if (requestedAmount === null) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `Payment amount must be between R 0.01 and the outstanding balance of R ${balance.balanceDue.toFixed(2)}.`
      });
      return;
    }
    const paymentAmount = roundMoney(requestedAmount);
    const payment = {
      id: `pay-${crypto3.randomUUID()}`,
      amount: paymentAmount,
      method,
      date: getTodayISO(),
      reference: reference || doc.number,
      recordedBy: req.auth.name
    };
    const nextPayments = [...doc.payments || [], payment];
    const updatedCandidate = {
      ...doc,
      payments: nextPayments,
      paymentMethod: method
    };
    const newBalance = getDocumentBalance(updatedCandidate);
    const fullyPaid = newBalance.balanceCents <= 0;
    const nextStatus = fullyPaid ? "Paid" : "Partially Paid";
    const finalDoc = {
      ...updatedCandidate,
      status: nextStatus,
      paidAt: fullyPaid ? getTodayISO() : void 0
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => d.id === docId ? finalDoc : d)
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "payment.recorded",
      entityType: "document",
      entityId: doc.id,
      details: `${doc.number}: R ${paymentAmount.toFixed(2)} via ${method} (${nextStatus})`,
      ip: getClientIp(req)
    });
    sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: finalDoc, payment });
  });
  app2.post("/api/documents/:id/void", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "document_void", "create")) {
      res.status(403).json({ error: "Only workspace owners may void documents." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const docId = sanitizeText(req.params.id, 80);
    const reason = sanitizeText(req.body?.reason, 220);
    if (!reason || reason.length < 3) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Please provide a reason for voiding this document." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    const doc = ws?.documents.find((d) => d.id === docId);
    if (!ws || !doc) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Document not found." });
      return;
    }
    if (doc.status === "Voided") {
      sendWithIdempotency(req, res, idemKey, 409, { error: "Document is already voided." });
      return;
    }
    const wasStockDeducted = doc.type === "invoice" && doc.status !== "Draft";
    const qtyByProduct = /* @__PURE__ */ new Map();
    if (wasStockDeducted) {
      for (const li of doc.items) {
        if (li.productId) qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.quantity);
      }
    }
    const today = getTodayISO();
    const restockMovements = [];
    const nextProducts = ws.products.map((prod) => {
      const restore = qtyByProduct.get(prod.id);
      if (!restore || prod.isService) return prod;
      restockMovements.push({
        id: `mov-${crypto3.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: "in",
        quantityChange: restore,
        reason: `Voided Invoice (${doc.number})`,
        date: today,
        recordedBy: req.auth.name
      });
      return { ...prod, quantity: Math.round((prod.quantity + restore) * 1e3) / 1e3 };
    });
    const voidedDoc = {
      ...doc,
      status: "Voided",
      voidReason: reason,
      voidedAt: today,
      voidedBy: req.auth.name
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: curr.documents.map((d) => d.id === docId ? voidedDoc : d),
      products: nextProducts,
      stockMovements: [...restockMovements, ...curr.stockMovements]
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "document.voided",
      entityType: "document",
      entityId: doc.id,
      details: `${doc.number}: ${reason}`,
      ip: getClientIp(req)
    });
    sendWithIdempotency(req, res, idemKey, 200, { ok: true, document: voidedDoc });
  });
  app2.post("/api/documents/:id/credit-note", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "credit_note", "create")) {
      res.status(403).json({ error: "Only workspace owners may issue credit notes." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const docId = sanitizeText(req.params.id, 80);
    const reason = sanitizeText(req.body?.reason, 220) || "Credit note issued";
    const restockItems = Boolean(req.body?.restockItems);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const invoice = ws?.documents.find((d) => d.id === docId && d.type === "invoice");
    if (!ws || !invoice) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Invoice not found." });
      return;
    }
    if (invoice.status === "Draft" || invoice.status === "Voided") {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: "Credit notes can only be issued against active Sent, Partially Paid, or Paid invoices."
      });
      return;
    }
    const nextSeqNum = Math.max(
      ws.settings.nextCreditNoteNumber || ws.documents.filter((d) => d.type === "credit_note").length + 1,
      1
    );
    const cnNumber = formatSeqNumber(ws.settings.creditNotePrefix, "CN", nextSeqNum);
    const today = getTodayISO();
    const qtyByProduct = /* @__PURE__ */ new Map();
    if (restockItems) {
      for (const li of invoice.items) {
        if (li.productId) qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.quantity);
      }
    }
    const movements = [];
    const nextProducts = ws.products.map((prod) => {
      const restore = qtyByProduct.get(prod.id);
      if (!restore || prod.isService) return prod;
      movements.push({
        id: `mov-${crypto3.randomUUID()}`,
        productId: prod.id,
        productName: prod.name,
        type: "in",
        quantityChange: restore,
        reason: `Credit Note (${cnNumber} for ${invoice.number})`,
        date: today,
        recordedBy: req.auth.name
      });
      return { ...prod, quantity: Math.round((prod.quantity + restore) * 1e3) / 1e3 };
    });
    const creditNote = {
      id: `doc-${crypto3.randomUUID()}`,
      type: "credit_note",
      number: cnNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      customerCompany: invoice.customerCompany,
      customerPhone: invoice.customerPhone,
      customerAddress: invoice.customerAddress,
      customerVatNumber: invoice.customerVatNumber,
      issueDate: today,
      dueDate: today,
      items: invoice.items.map((i) => ({ ...i, id: `li-${crypto3.randomUUID()}` })),
      vatEnabled: invoice.vatEnabled,
      discountPercent: invoice.discountPercent,
      status: "Sent",
      notes: `Credit note for ${invoice.number}: ${reason}`,
      creditForDocumentId: invoice.id,
      creditForNumber: invoice.number
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      documents: [creditNote, ...curr.documents],
      products: nextProducts,
      stockMovements: [...movements, ...curr.stockMovements],
      settings: {
        ...curr.settings,
        nextCreditNoteNumber: nextSeqNum + 1
      }
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "document.credit_note_issued",
      entityType: "document",
      entityId: creditNote.id,
      details: `${cnNumber} for ${invoice.number}: ${reason}`,
      ip: getClientIp(req)
    });
    sendWithIdempotency(req, res, idemKey, 201, { creditNote });
  });
  app2.get("/api/documents/:id/pdf", requireAuth, async (req, res) => {
    if (!canPerform(req.auth.role, "documents", "read")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const rawDoc = ws?.documents.find((d) => d.id === id);
    if (!ws || !rawDoc) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    const doc = { ...rawDoc, status: deriveDocumentStatus(rawDoc, getTodayISO()) };
    const safeSettings = serializeWorkspaceForRole(ws, req.auth).settings;
    const pdfBuf = await generateDocumentPdfBuffer(doc, safeSettings);
    const safeName = `${doc.number.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.send(pdfBuf);
  });
  app2.post("/api/expenses", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "expenses", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const date = isValidCalendarISODate(req.body?.date) ? req.body.date : getTodayISO();
    const category = req.body?.category;
    const supplier = sanitizeText(req.body?.supplier, 140);
    const description = sanitizeText(req.body?.description, 260);
    const amount = parseBoundedNumber(req.body?.amount, 0.01, 1e7);
    const rawVat = req.body?.vatAmount !== void 0 && req.body.vatAmount !== "" ? parseBoundedNumber(req.body.vatAmount, 0, 1e7) : 0;
    const paid = Boolean(req.body?.paid);
    const receiptName = sanitizeText(req.body?.receiptName, 140) || void 0;
    const receiptDataUrl = validateUploadReference(req.body?.receiptDataUrl, req.auth.tenantId, "receipt");
    if (!isOneOf(category, EXPENSE_CATEGORIES) || !supplier || amount === null || rawVat === null) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Valid category, supplier, and amount are required." });
      return;
    }
    if (rawVat > amount) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Input VAT cannot exceed the total expense amount." });
      return;
    }
    const expense = {
      id: `exp-${crypto3.randomUUID()}`,
      date,
      category,
      supplier,
      description: description || `${category} - ${supplier}`,
      amount: roundMoney(amount),
      vatAmount: rawVat > 0 ? roundMoney(rawVat) : 0,
      paid,
      receiptName,
      receiptDataUrl
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      expenses: [expense, ...curr.expenses]
    }));
    sendWithIdempotency(req, res, idemKey, 201, { expense });
  });
  app2.patch("/api/expenses/:id/toggle-paid", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "expenses", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const existing = ws?.expenses.find((e) => e.id === id);
    if (!existing) {
      res.status(404).json({ error: "Expense not found." });
      return;
    }
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      expenses: curr.expenses.map((e) => e.id === id ? { ...e, paid: !e.paid } : e)
    }));
    res.json({ ok: true, paid: !existing.paid });
  });
  app2.post("/api/staff/:id/clock", requireAuth, (req, res) => {
    const canClockAny = canPerform(req.auth.role, "staff", "read");
    const canClockOwn = canPerform(req.auth.role, "staff", "read_own");
    if (!canClockAny && !canClockOwn) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const staffId = sanitizeText(req.params.id, 80);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!ws || !member) {
      res.status(404).json({ error: "Staff member not found." });
      return;
    }
    if (!canClockAny && member.email.toLowerCase() !== req.auth.email.toLowerCase()) {
      res.status(403).json({ error: "Staff can only clock in/out for their own profile." });
      return;
    }
    const now = /* @__PURE__ */ new Date();
    const todayISO = getTodayISO(now);
    const nowISO = now.toISOString();
    updateTenantWorkspace(req.auth.tenantId, (curr) => {
      const entries = [...curr.timeEntries || []];
      const openIdx = entries.findIndex((e) => e.staffId === staffId && !e.clockOut);
      if (openIdx >= 0) {
        const open = entries[openIdx];
        const startMs = Date.parse(open.clockIn);
        const durationHours = Number.isFinite(startMs) ? Math.max(0, Number(((now.getTime() - startMs) / 36e5).toFixed(2))) : 0;
        entries[openIdx] = {
          ...open,
          clockOut: nowISO,
          durationHours
        };
      } else {
        const newEntry = {
          id: `te-${crypto3.randomUUID()}`,
          staffId,
          date: todayISO,
          clockIn: nowISO
        };
        entries.push(newEntry);
      }
      return { ...curr, timeEntries: entries };
    });
    res.json({ ok: true });
  });
  app2.post("/api/leave", requireAuth, (req, res) => {
    const canAny = canPerform(req.auth.role, "leave", "read");
    const canOwn = canPerform(req.auth.role, "leave", "read_own");
    if (!canAny && !canOwn) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const staffId = sanitizeText(req.body?.staffId, 80);
    const type = req.body?.type;
    const startDate = req.body?.startDate;
    const endDate = req.body?.endDate;
    const reason = sanitizeText(req.body?.reason, 220) || "Leave request";
    if (!isOneOf(type, LEAVE_TYPES) || !isValidCalendarISODate(startDate) || !isValidCalendarISODate(endDate)) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Valid leave type and calendar dates are required." });
      return;
    }
    if (endDate < startDate) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Leave end date cannot be before start date." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!ws || !member) {
      sendWithIdempotency(req, res, idemKey, 404, { error: "Staff member not found." });
      return;
    }
    if (!canAny && member.email.toLowerCase() !== req.auth.email.toLowerCase()) {
      sendWithIdempotency(req, res, idemKey, 403, { error: "Staff can only request leave for themselves." });
      return;
    }
    const workingDays = countSAWorkingDays(startDate, endDate);
    if (workingDays <= 0) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: "Selected date range contains 0 South African working days (weekends/public holidays only)."
      });
      return;
    }
    const overlapping = ws.leaveRequests.find(
      (r) => r.staffId === member.id && r.status !== "Declined" && r.startDate <= endDate && r.endDate >= startDate
    );
    if (overlapping) {
      sendWithIdempotency(req, res, idemKey, 409, {
        error: `Leave dates overlap an existing ${overlapping.status.toLowerCase()} request (${overlapping.startDate} to ${overlapping.endDate}).`
      });
      return;
    }
    if (type === "Annual" && workingDays > member.leaveBalance) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `Requested ${workingDays} working day(s) exceeds available annual leave balance (${member.leaveBalance} days).`
      });
      return;
    }
    const request = {
      id: `lv-${crypto3.randomUUID()}`,
      staffId: member.id,
      staffName: member.name,
      type,
      startDate,
      endDate,
      days: workingDays,
      reason,
      status: "Pending"
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      leaveRequests: [request, ...curr.leaveRequests]
    }));
    sendWithIdempotency(req, res, idemKey, 201, { leaveRequest: request });
  });
  app2.post("/api/leave/:id/decide", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "leave_decide", "update")) {
      res.status(403).json({ error: "Only workspace owners can approve or decline leave requests." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    const decision = req.body?.decision;
    if (!isOneOf(decision, ["Approved", "Declined"])) {
      res.status(400).json({ error: "Invalid decision." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    const target = ws?.leaveRequests.find((r) => r.id === id);
    if (!ws || !target) {
      res.status(404).json({ error: "Leave request not found." });
      return;
    }
    if (target.status !== "Pending") {
      res.status(409).json({ error: `Leave request has already been ${target.status.toLowerCase()}.` });
      return;
    }
    if (decision === "Approved" && target.type === "Annual") {
      const member = ws.staff.find((s) => s.id === target.staffId);
      if (!member || member.leaveBalance < target.days) {
        res.status(400).json({
          error: `Cannot approve: ${target.staffName} only has ${member?.leaveBalance ?? 0} annual leave day(s) remaining.`
        });
        return;
      }
    }
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      leaveRequests: curr.leaveRequests.map((r) => r.id === id ? { ...r, status: decision } : r),
      staff: decision === "Approved" && target.type === "Annual" ? curr.staff.map(
        (s) => s.id === target.staffId ? { ...s, leaveBalance: s.leaveBalance - target.days } : s
      ) : curr.staff
    }));
    res.json({ ok: true });
  });
  app2.post("/api/hr/documents", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "hr", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const staffId = sanitizeText(req.body?.staffId, 80);
    const docType = req.body?.docType;
    const fileName = sanitizeText(req.body?.fileName, 140) || "document.pdf";
    const fileSize = sanitizeText(req.body?.fileSize, 32) || "Uploaded file";
    const fileDataUrl = validateUploadReference(req.body?.fileDataUrl, req.auth.tenantId, "hr-doc");
    const ws = getTenantWorkspace(req.auth.tenantId);
    const member = ws?.staff.find((s) => s.id === staffId);
    if (!member || !isOneOf(docType, HR_DOC_TYPES) || !fileDataUrl) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: "Valid staff member, HR document type, and uploaded HR file are required."
      });
      return;
    }
    const hrDoc = {
      id: `hrd-${crypto3.randomUUID()}`,
      staffId: member.id,
      staffName: member.name,
      docType,
      fileName,
      uploadedAt: getTodayISO(),
      fileSize,
      fileDataUrl
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      hrDocs: [hrDoc, ...curr.hrDocs]
    }));
    sendWithIdempotency(req, res, idemKey, 201, { hrDoc });
  });
  app2.post("/api/hr/reminders/:id/toggle", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "hr", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const id = sanitizeText(req.params.id, 80);
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      hrReminders: curr.hrReminders.map((r) => r.id === id ? { ...r, completed: !r.completed } : r)
    }));
    res.json({ ok: true });
  });
  app2.post("/api/email", requireAuth, async (req, res) => {
    if (!canPerform(req.auth.role, "email", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const idemKey = checkIdempotency(req, res);
    if (idemKey === "__REPLAYED__") return;
    const customerId = sanitizeText(req.body?.customerId, 80);
    const subject = sanitizeText(req.body?.subject, 160);
    const body = sanitizeMultilineText(req.body?.body, 4e3);
    const templateTag = sanitizeText(req.body?.templateTag, 60) || void 0;
    const attachmentDocId = sanitizeText(req.body?.attachmentDocId, 80) || void 0;
    const logManual = Boolean(req.body?.logManual);
    const ws = getTenantWorkspace(req.auth.tenantId);
    const customer = ws?.customers.find((c) => c.id === customerId);
    if (!ws || !customer || !subject || !body) {
      sendWithIdempotency(req, res, idemKey, 400, { error: "Customer, subject, and message body are required." });
      return;
    }
    if (!customer.email || !isValidEmail(customer.email)) {
      sendWithIdempotency(req, res, idemKey, 400, {
        error: `${customer.name} does not have an email address on file. Add their email on the Customers page first.`
      });
      return;
    }
    let attachmentLabel;
    let pdfAttachments = [];
    if (attachmentDocId) {
      const targetDoc = ws.documents.find((d) => d.id === attachmentDocId);
      if (targetDoc) {
        const safeSettings = serializeWorkspaceForRole(ws, req.auth).settings;
        const pdfBuf = await generateDocumentPdfBuffer(
          { ...targetDoc, status: deriveDocumentStatus(targetDoc, getTodayISO()) },
          safeSettings
        );
        const filename = `${targetDoc.number.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
        attachmentLabel = filename;
        pdfAttachments = [{ filename, content: pdfBuf, contentType: "application/pdf" }];
      }
    }
    const mailConfigured = mailer.isConfigured();
    if (!mailConfigured && !logManual) {
      sendWithIdempotency(req, res, idemKey, 503, {
        configured: false,
        error: 'Email delivery is not configured on this server. Open in your email app or choose "Log as sent manually".'
      });
      return;
    }
    let status = "logged-only";
    let providerError;
    if (mailConfigured && !logManual) {
      const sendRes = await mailer.sendMail({
        to: customer.email,
        subject,
        text: body,
        replyTo: ws.settings.email || void 0,
        attachments: pdfAttachments
      });
      if (sendRes.ok) {
        status = "sent";
      } else {
        status = "failed";
        providerError = sendRes.error;
      }
    }
    const emailMsg = {
      id: `em-${crypto3.randomUUID()}`,
      customerId: customer.id,
      toEmail: customer.email,
      subject,
      body,
      direction: "outbound",
      timestamp: nowSASTTimestamp(),
      templateTag,
      attachmentLabel,
      status,
      providerError,
      sentBy: req.auth.name
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      emailMessages: [emailMsg, ...curr.emailMessages]
    }));
    if (status === "failed") {
      sendWithIdempotency(req, res, idemKey, 502, {
        error: `Email delivery failed: ${providerError || "provider error"}`,
        message: emailMsg
      });
      return;
    }
    sendWithIdempotency(req, res, idemKey, 201, { message: emailMsg });
  });
  app2.put("/api/settings", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "settings", "update")) {
      res.status(403).json({ error: "Only workspace owners can modify business settings." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found." });
      return;
    }
    const nextVatNumber = req.body?.vatNumber !== void 0 ? sanitizeText(req.body.vatNumber, 20).replace(/\s+/g, "") : ws.settings.vatNumber;
    const nextRegNumber = req.body?.regNumber !== void 0 ? sanitizeText(req.body.regNumber, 30) : ws.settings.regNumber;
    const nextPhone = req.body?.phone !== void 0 ? sanitizeText(req.body.phone, 32) : ws.settings.phone;
    const nextEmail = req.body?.email !== void 0 ? sanitizeText(req.body.email, 140).toLowerCase() : ws.settings.email;
    const nextBranchCode = req.body?.branchCode !== void 0 ? sanitizeText(req.body.branchCode, 20).replace(/\s+/g, "") : ws.settings.branchCode;
    const nextAccountNumberPlain = req.body?.accountNumber !== void 0 ? sanitizeText(req.body.accountNumber, 30).replace(/\s+/g, "") : void 0;
    const nextVatDefault = typeof req.body?.vatEnabledByDefault === "boolean" ? req.body.vatEnabledByDefault : ws.settings.vatEnabledByDefault;
    if (nextVatNumber && !isValidSAVatNumber(nextVatNumber)) {
      res.status(400).json({ error: "SA VAT number must be 10 digits starting with 4 (e.g. 4190284751)." });
      return;
    }
    if (nextVatDefault && !isValidSAVatNumber(nextVatNumber)) {
      res.status(400).json({ error: "Enter a valid 10-digit SA VAT number before enabling VAT by default." });
      return;
    }
    if (nextRegNumber && !isValidSARegNumber(nextRegNumber)) {
      res.status(400).json({ error: "Company registration number must follow YYYY/NNNNNN/NN (e.g. 2021/482910/07)." });
      return;
    }
    if (nextPhone && !isValidSAPhone(nextPhone)) {
      res.status(400).json({ error: "Please enter a valid South African phone number." });
      return;
    }
    if (nextEmail && !isValidEmail(nextEmail)) {
      res.status(400).json({ error: "Invalid business email address." });
      return;
    }
    if (nextBranchCode && !isValidBranchCode(nextBranchCode)) {
      res.status(400).json({ error: "SA bank branch code must be 6 digits." });
      return;
    }
    if (nextAccountNumberPlain !== void 0 && nextAccountNumberPlain && !isValidBankAccountNumber(nextAccountNumberPlain)) {
      res.status(400).json({ error: "Bank account number must be 6 to 16 digits." });
      return;
    }
    const nextInvCounter = req.body?.nextInvoiceNumber !== void 0 ? parseBoundedNumber(req.body.nextInvoiceNumber, ws.settings.nextInvoiceNumber || 1, 9999999) : ws.settings.nextInvoiceNumber || 1;
    const nextQuoCounter = req.body?.nextQuoteNumber !== void 0 ? parseBoundedNumber(req.body.nextQuoteNumber, ws.settings.nextQuoteNumber || 1, 9999999) : ws.settings.nextQuoteNumber || 1;
    if (nextInvCounter === null || nextQuoCounter === null) {
      res.status(400).json({ error: "Document sequence counters can only stay equal or move forward." });
      return;
    }
    let nextLogoUrl = ws.settings.logoUrl;
    if (req.body?.logoUrl === "") {
      nextLogoUrl = void 0;
    } else if (typeof req.body?.logoUrl === "string" && req.body.logoUrl.trim()) {
      const validated = validateUploadReference(req.body.logoUrl, req.auth.tenantId, "logo");
      if (!validated) {
        res.status(400).json({ error: "Invalid logo reference. Upload a logo image first." });
        return;
      }
      nextLogoUrl = validated;
    }
    const updatedSettings = {
      ...ws.settings,
      companyName: req.body?.companyName !== void 0 ? sanitizeText(req.body.companyName, 140) || ws.settings.companyName : ws.settings.companyName,
      tradingAs: req.body?.tradingAs !== void 0 ? sanitizeText(req.body.tradingAs, 140) : ws.settings.tradingAs,
      vatNumber: nextVatNumber,
      regNumber: nextRegNumber,
      address: req.body?.address !== void 0 ? sanitizeText(req.body.address, 260) : ws.settings.address,
      phone: nextPhone ? formatSAPhone(nextPhone) : "",
      email: nextEmail,
      vatEnabledByDefault: nextVatDefault,
      bankName: req.body?.bankName !== void 0 ? sanitizeText(req.body.bankName, 100) : ws.settings.bankName,
      accountName: req.body?.accountName !== void 0 ? sanitizeText(req.body.accountName, 120) : ws.settings.accountName,
      accountNumber: nextAccountNumberPlain !== void 0 ? encryptSensitiveValue(nextAccountNumberPlain) : ws.settings.accountNumber,
      branchCode: nextBranchCode,
      accountType: req.body?.accountType !== void 0 ? sanitizeText(req.body.accountType, 80) : ws.settings.accountType,
      plan: isOneOf(req.body?.plan, PLANS) ? req.body.plan : ws.settings.plan,
      logoUrl: nextLogoUrl,
      invoicePrefix: req.body?.invoicePrefix !== void 0 ? sanitizeText(req.body.invoicePrefix, 10).toUpperCase() || "INV" : ws.settings.invoicePrefix || "INV",
      quotePrefix: req.body?.quotePrefix !== void 0 ? sanitizeText(req.body.quotePrefix, 10).toUpperCase() || "QUO" : ws.settings.quotePrefix || "QUO",
      nextInvoiceNumber: Math.floor(nextInvCounter),
      nextQuoteNumber: Math.floor(nextQuoCounter),
      allowBackorder: typeof req.body?.allowBackorder === "boolean" ? req.body.allowBackorder : Boolean(ws.settings.allowBackorder)
    };
    updateTenantWorkspace(req.auth.tenantId, (curr) => ({
      ...curr,
      settings: updatedSettings
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "settings.updated",
      entityType: "settings",
      entityId: req.auth.tenantId,
      ip: getClientIp(req)
    });
    res.json({ settings: serializeWorkspaceForRole({ ...ws, settings: updatedSettings }, req.auth).settings });
  });
  app2.post("/api/team", requireAuth, signupTeamLimiter, async (req, res) => {
    if (!canPerform(req.auth.role, "team", "create")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const name = sanitizeText(req.body?.name, 100);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const role = req.body?.role;
    const tempPassword = typeof req.body?.tempPassword === "string" ? req.body.tempPassword : "";
    if (!name || !isValidEmail(email) || !isOneOf(role, ROLES)) {
      res.status(400).json({ error: "Valid name, email, and role are required." });
      return;
    }
    const pwCheck = validatePasswordPolicy(tempPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (findUserByEmail(email)) {
      res.status(409).json({ error: "Unable to invite that email address (already registered)." });
      return;
    }
    const passwordHash = await hashPassword(tempPassword);
    const member = addTeamUserToTenant(req.auth.tenantId, {
      name,
      email,
      role,
      passwordHash,
      emailVerified: true
    });
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "team.user_invited",
      entityType: "user",
      entityId: member.id,
      details: `${member.email} (${role})`,
      ip: getClientIp(req)
    });
    res.status(201).json({ member });
  });
  app2.patch("/api/team/:id/role", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "team", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    const role = req.body?.role;
    if (!isOneOf(role, ROLES)) {
      res.status(400).json({ error: "Invalid role." });
      return;
    }
    if (targetId === req.auth.userId && role !== "owner") {
      res.status(400).json({ error: "You cannot downgrade your own Owner role." });
      return;
    }
    const ok = updateTeamMemberRole(req.auth.tenantId, targetId, role);
    if (!ok) {
      res.status(404).json({ error: "Team member not found in your workspace." });
      return;
    }
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "team.role_changed",
      entityType: "user",
      entityId: targetId,
      details: `New role: ${role}`,
      ip: getClientIp(req)
    });
    res.json({ ok: true });
  });
  app2.post("/api/team/:id/reset-password", requireAuth, async (req, res) => {
    if (!canPerform(req.auth.role, "team", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    const tempPassword = typeof req.body?.tempPassword === "string" ? req.body.tempPassword : "";
    const pwCheck = validatePasswordPolicy(tempPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    const target = findUserById(targetId);
    if (!target || target.tenantId !== req.auth.tenantId) {
      res.status(404).json({ error: "Team member not found in your workspace." });
      return;
    }
    const hash = await hashPassword(tempPassword);
    updateUserRecord(targetId, (u) => ({
      ...u,
      passwordHash: hash,
      mustChangePassword: true,
      tokenVersion: (u.tokenVersion || 1) + 1
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "team.password_reset",
      entityType: "user",
      entityId: targetId,
      ip: getClientIp(req)
    });
    res.json({ ok: true });
  });
  app2.patch("/api/team/:id/active", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "team", "update")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    if (typeof req.body?.active !== "boolean") {
      res.status(400).json({ error: "Boolean active flag is required." });
      return;
    }
    if (targetId === req.auth.userId && req.body.active === false) {
      res.status(400).json({ error: "You cannot deactivate your own signed-in account." });
      return;
    }
    const result = setTeamMemberActive(req.auth.tenantId, targetId, req.body.active);
    if (!result.ok) {
      res.status(400).json({ error: result.error || "Could not update team member status." });
      return;
    }
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: req.body.active ? "team.user_reactivated" : "team.user_deactivated",
      entityType: "user",
      entityId: targetId,
      ip: getClientIp(req)
    });
    res.json({ ok: true });
  });
  app2.delete("/api/team/:id", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "team", "delete")) {
      res.status(403).json({ error: "Permission denied." });
      return;
    }
    const targetId = sanitizeText(req.params.id, 80);
    if (targetId === req.auth.userId) {
      res.status(400).json({ error: "Use Privacy & Legal to delete your own account." });
      return;
    }
    const result = removeTeamMember(req.auth.tenantId, targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error || "Could not remove team member." });
      return;
    }
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "team.user_removed",
      entityType: "user",
      entityId: targetId,
      ip: getClientIp(req)
    });
    res.json({ ok: true });
  });
  app2.get("/api/audit-logs", requireAuth, (req, res) => {
    if (!canPerform(req.auth.role, "audit", "read")) {
      res.status(403).json({ error: "Only workspace owners can view the audit log." });
      return;
    }
    const ws = getTenantWorkspace(req.auth.tenantId);
    res.json({ auditLog: ws?.auditLog || [] });
  });
  app2.patch("/api/privacy/consent", requireAuth, (req, res) => {
    const marketingOptIn = Boolean(req.body?.marketingOptIn);
    const acceptPolicy = Boolean(req.body?.acceptPolicy);
    const updated = updateUserConsent(req.auth.userId, {
      marketingOptIn,
      policyVersion: POLICY_VERSION,
      ip: getClientIp(req),
      userAgent: sanitizeText(req.headers["user-agent"] || "", 240),
      acceptPolicy
    });
    if (!updated) {
      res.status(404).json({ error: "User record not found." });
      return;
    }
    const refreshed = findUserById(req.auth.userId);
    res.json({ consent: updated, user: refreshed ? toAuthUser(refreshed) : void 0 });
  });
  app2.get("/api/privacy/export", requireAuth, (req, res) => {
    const user = findUserById(req.auth.userId);
    const ws = getTenantWorkspace(req.auth.tenantId);
    if (!user || !ws) {
      res.status(404).json({ error: "Data export unavailable." });
      return;
    }
    const filtered = serializeWorkspaceForRole(ws, req.auth);
    const uploadsIndex = listUploadsForTenant(req.auth.tenantId).filter((u) => canAccessUploadPurpose(req.auth.role, u.purpose)).map((u) => ({
      id: u.id,
      purpose: u.purpose,
      originalName: u.originalName,
      mimeType: u.mimeType,
      sizeBytes: u.sizeBytes,
      createdAt: u.createdAt
    }));
    appendAuditLog(req.auth.tenantId, {
      actorUserId: req.auth.userId,
      actorEmail: req.auth.email,
      actorName: req.auth.name,
      action: "popia.data_exported",
      entityType: "workspace",
      entityId: req.auth.tenantId,
      ip: getClientIp(req)
    });
    res.json({
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      popiaNotice: "CentricLabs POPIA Section 23 Personal & Operational Data Export (role-scoped)",
      userAccount: toAuthUser(user),
      workspaceSummary: {
        tenantId: ws.tenantId,
        companyName: ws.settings.companyName,
        role: req.auth.role
      },
      data: {
        ...filtered,
        uploadsIndex
      }
    });
  });
  app2.post("/api/privacy/deletion-request", requireAuth, async (req, res) => {
    const scope = req.body?.scope;
    const customerId = sanitizeText(req.body?.customerId, 80);
    const reason = sanitizeMultilineText(req.body?.reason, 500) || "POPIA Section 24 deletion request";
    const confirmed = req.body?.confirmed === true;
    const executeNow = Boolean(req.body?.executeNow);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!isOneOf(scope, ["my-account", "entire-workspace", "customer-record"])) {
      res.status(400).json({ error: "Invalid deletion scope." });
      return;
    }
    if (!confirmed) {
      res.status(400).json({ error: "Please tick the confirmation checkbox before proceeding." });
      return;
    }
    const user = findUserById(req.auth.userId);
    const ws = getTenantWorkspace(req.auth.tenantId);
    if (!user || !ws) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (scope === "customer-record") {
      if (!canPerform(req.auth.role, "customers", "delete")) {
        res.status(403).json({ error: "Only workspace owners can erase customer records." });
        return;
      }
      const customer = ws.customers.find((c) => c.id === customerId);
      if (!customer) {
        res.status(404).json({ error: "Customer not found." });
        return;
      }
      if (executeNow) {
        const pwOk = await verifyPassword(password, user.passwordHash);
        if (!pwOk) {
          res.status(401).json({ error: "Password confirmation failed." });
          return;
        }
        const anonRes = anonymizeOrDeleteCustomerRecord(req.auth.tenantId, customer.id);
        const rec3 = addDeletionRequest(req.auth.tenantId, {
          requestedByUserId: user.id,
          requestedByName: user.name,
          requestedByEmail: user.email,
          scope,
          targetLabel: `${customer.name}${customer.company ? ` (${customer.company})` : ""}`,
          reason,
          status: "Completed"
        });
        appendAuditLog(req.auth.tenantId, {
          actorUserId: user.id,
          actorEmail: user.email,
          actorName: user.name,
          action: "popia.customer_erased",
          entityType: "customer",
          entityId: customer.id,
          details: `Retained ${anonRes.retainedFinancialDocCount} anonymised tax document(s)`,
          ip: getClientIp(req)
        });
        res.json({
          ok: true,
          executed: true,
          retainedFinancialDocCount: anonRes.retainedFinancialDocCount,
          request: rec3
        });
        return;
      }
      const rec2 = addDeletionRequest(req.auth.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: customer.name,
        reason,
        status: "Pending Review"
      });
      res.status(201).json({ ok: true, executed: false, request: rec2 });
      return;
    }
    if (scope === "entire-workspace") {
      if (req.auth.role !== "owner") {
        res.status(403).json({ error: "Only a workspace owner can delete the entire business workspace." });
        return;
      }
      if (executeNow) {
        const pwOk = await verifyPassword(password, user.passwordHash);
        if (!pwOk) {
          res.status(401).json({ error: "Password confirmation failed." });
          return;
        }
        addDeletionRequest(req.auth.tenantId, {
          requestedByUserId: user.id,
          requestedByName: user.name,
          requestedByEmail: user.email,
          scope,
          targetLabel: ws.settings.companyName,
          reason,
          status: "Completed"
        });
        deleteTenantWorkspace(req.auth.tenantId);
        clearSessionCookie(req, res);
        res.json({ ok: true, executed: true, signedOut: true });
        return;
      }
      const rec2 = addDeletionRequest(req.auth.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: ws.settings.companyName,
        reason,
        status: "Pending Review"
      });
      res.status(201).json({ ok: true, executed: false, request: rec2 });
      return;
    }
    const tenantUsers = listTenantUsers(req.auth.tenantId);
    if (executeNow) {
      const pwOk = await verifyPassword(password, user.passwordHash);
      if (!pwOk) {
        res.status(401).json({ error: "Password confirmation failed." });
        return;
      }
      if (tenantUsers.length > 1 && user.role === "owner") {
        const otherOwners = tenantUsers.filter((u) => u.id !== user.id && u.role === "owner" && u.active !== false);
        if (otherOwners.length === 0) {
          res.status(409).json({
            error: 'Assign another active Owner in Settings before deleting your account, or choose "Erase Entire Workspace".'
          });
          return;
        }
      }
      addDeletionRequest(req.auth.tenantId, {
        requestedByUserId: user.id,
        requestedByName: user.name,
        requestedByEmail: user.email,
        scope,
        targetLabel: user.email,
        reason,
        status: "Completed"
      });
      const delRes = deleteUserAccountById(user.id, req.auth.tenantId);
      if (!delRes.ok) {
        res.status(409).json({ error: delRes.error || "Could not delete account." });
        return;
      }
      clearSessionCookie(req, res);
      res.json({ ok: true, executed: true, signedOut: true, workspaceDeleted: delRes.workspaceDeleted });
      return;
    }
    const rec = addDeletionRequest(req.auth.tenantId, {
      requestedByUserId: user.id,
      requestedByName: user.name,
      requestedByEmail: user.email,
      scope,
      targetLabel: user.email,
      reason,
      status: "Pending Review"
    });
    res.status(201).json({ ok: true, executed: false, request: rec });
  });
  app2.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  return app2;
}
async function startServer() {
  validateSecurityConfiguration();
  const isProd = process.env.NODE_ENV === "production";
  const distDir = path2.resolve(process.cwd(), "dist");
  const distIndex = path2.join(distDir, "index.html");
  if (isProd && !fs2.existsSync(distIndex)) {
    throw new Error(`FATAL: ${distIndex} is missing. Run "npm run build" before starting the production server.`);
  }
  loadDb();
  const app2 = createApp();
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app2.use(vite.middlewares);
  } else {
    app2.use(
      "/assets",
      express.static(path2.join(distDir, "assets"), {
        maxAge: "1y",
        immutable: true,
        fallthrough: false
      })
    );
    app2.use(
      express.static(distDir, {
        maxAge: "1h",
        index: false
      })
    );
    app2.get("*", (req, res) => {
      if (/\.[a-zA-Z0-9]{1,8}$/.test(req.path)) {
        res.status(404).send("Not found");
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(distIndex);
    });
  }
  const server = app2.listen(PORT, "0.0.0.0", () => {
    console.log(
      `CentricLabs SME Suite server running on http://localhost:${PORT} (mode=${isProd ? "production" : "development"}, demo=${process.env.SEED_DEMO === "true"})`
    );
  });
  return server;
}
var app = createApp();
if (process.env.VITEST !== "true") {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
export {
  app,
  createApp,
  startServer
};
