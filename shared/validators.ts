const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  'password1234',
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty',
  'qwerty123',
  'admin123',
  'admin1234',
  'welcome1',
  'welcome123',
  'letmein123',
  'centriclabs',
  'southafrica',
  'johannesburg',
  'pretoria123',
  'iloveyou123',
  'abc123456',
  'changeme1',
  'changeme123',
]);

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export function validatePasswordPolicy(password: unknown): { ok: true } | { ok: false; error: string } {
  if (typeof password !== 'string') {
    return { ok: false, error: 'Password is required.' };
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.` };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, error: `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.` };
  }
  if (!password.trim()) {
    return { ok: false, error: 'Password cannot consist only of spaces.' };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase().trim())) {
    return { ok: false, error: 'That password is too common. Please choose a stronger, unique password.' };
  }
  return { ok: true };
}

export function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  checks: { length: boolean; upperLower: boolean; digitOrSymbol: boolean; notCommon: boolean };
} {
  const length = password.length >= PASSWORD_MIN_LENGTH;
  const upperLower = /[a-z]/.test(password) && /[A-Z]/.test(password);
  const digitOrSymbol = /[\d\W_]/.test(password);
  const notCommon = password.length > 0 && !COMMON_PASSWORDS.has(password.toLowerCase().trim());

  const passed = [length, upperLower, digitOrSymbol, notCommon].filter(Boolean).length;
  const score = (!length && password.length > 0 ? Math.min(1, passed) : passed) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<0 | 1 | 2 | 3 | 4, string> = {
    0: 'Too short',
    1: 'Weak',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };
  return {
    score,
    label: labels[score],
    checks: { length, upperLower, digitOrSymbol, notCommon },
  };
}

/**
 * Clean single-line text without mangling legitimate punctuation such as < or >.
 * React escapes all text nodes on output.
 */
export function sanitizeText(input: unknown, maxLength = 500): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Clean multiline text preserving newlines (\n) while stripping control characters.
 */
export function sanitizeMultilineText(input: unknown, maxLength = 4000): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

/**
 * Strict finite number parser: rejects '', null, booleans, arrays, NaN, Infinity.
 */
export function parseBoundedNumber(val: unknown, min: number, max: number): number | null {
  let num: number;
  if (typeof val === 'number') {
    num = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || !/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
    num = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function isOneOf<T extends string>(val: unknown, allowed: readonly T[]): val is T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val);
}

// South African business & field validators
export function isValidSAVatNumber(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const cleaned = val.replace(/\s+/g, '');
  return /^4\d{9}$/.test(cleaned);
}

export function isValidSARegNumber(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const cleaned = val.trim();
  return /^\d{4}\/\d{6}\/\d{2}$/.test(cleaned);
}

export function isValidSAPhone(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const digits = val.replace(/\D/g, '');
  if (digits.startsWith('27')) return digits.length === 11;
  if (digits.startsWith('0')) return digits.length === 10;
  return digits.length >= 8 && digits.length <= 15;
}

export function isValidBranchCode(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return /^\d{6}$/.test(val.replace(/\s+/g, ''));
}

export function isValidBankAccountNumber(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return /^\d{6,16}$/.test(val.replace(/\s+/g, ''));
}

export function isValidEAN13(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const cleaned = val.trim();
  if (!/^\d{13}$/.test(cleaned)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(cleaned[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(cleaned[12]);
}

export function formatSAPhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('27') && digits.length === 11) {
    return `+27 ${digits.slice(2, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `+27 ${digits.slice(1, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  return sanitizeText(input, 32);
}

/**
 * Prevents Excel / Calc CSV formula injection while safely quoting commas, quotes, newlines, and CR.
 */
export function escapeCsvCell(val: string | number | null | undefined): string {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  str = str.replace(/\r/g, ' ');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
