import { SA_PUBLIC_HOLIDAYS } from '../src/data/saHolidays.ts';

export const SAST_TIMEZONE = 'Africa/Johannesburg';

const SAST_PARTS_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function getSASTParts(date: Date = new Date()) {
  const parts = SAST_PARTS_FMT.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hourNum = Number(map.hour || '0') % 24;
  return {
    year: map.year || '1970',
    month: map.month || '01',
    day: map.day || '01',
    hour: String(hourNum).padStart(2, '0'),
    minute: map.minute || '00',
    second: map.second || '00',
  };
}

export function getTodayISO(date: Date = new Date()): string {
  const p = getSASTParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function nowSASTTime(date: Date = new Date()): string {
  const p = getSASTParts(date);
  return `${p.hour}:${p.minute}`;
}

export function nowSASTTimestamp(date: Date = new Date()): string {
  const p = getSASTParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

export function offsetDateISO(daysOffset: number, baseDate: Date = new Date()): string {
  const today = getTodayISO(baseDate);
  return addDaysToISO(today, daysOffset);
}

export function addDaysToISO(iso: string, daysOffset: number): string {
  const parts = iso.split('-').map(Number);
  const y = parts[0] || 1970;
  const m = parts[1] || 1;
  const d = parts[2] || 1;
  const utc = new Date(Date.UTC(y, m - 1, d + daysOffset));
  return utc.toISOString().slice(0, 10);
}

export function isValidCalendarISODate(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

export function formatDisplayDate(iso: string): string {
  if (!iso || !isValidCalendarISODate(iso)) return iso || '—';
  const [yStr, mStr, dStr] = iso.split('-');
  const mIdx = Number(mStr) - 1;
  const monthLabel = MONTH_NAMES[mIdx] || mStr;
  return `${dStr} ${monthLabel} ${yStr}`;
}

export function isSAWeekendOrHoliday(iso: string): { skip: boolean; holidayName?: string } {
  if (!isValidCalendarISODate(iso)) return { skip: false };
  const [y, m, d] = iso.split('-').map(Number);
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

/**
 * Counts inclusive working days in [startISO, endISO] excluding Sat/Sun and SA public holidays.
 */
export function countSAWorkingDays(startISO: string, endISO: string): number {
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

export function getSAWeekStartISO(date: Date = new Date()): string {
  const today = getTodayISO(date);
  const [y, m, d] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1)).getUTCDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  return addDaysToISO(today, mondayOffset);
}
