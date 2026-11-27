import { describe, expect, it } from 'vitest';
import {
  calcDocumentTotals,
  calcLineTotalsCents,
  formatShortZAR,
  formatZAR,
  getDocumentBalance,
  roundHalfUpCents,
} from '../shared/money.ts';
import {
  countSAWorkingDays,
  formatDisplayDate,
  getTodayISO,
  isSAWeekendOrHoliday,
  isValidCalendarISODate,
  offsetDateISO,
} from '../shared/dates.ts';
import {
  escapeCsvCell,
  isValidBankAccountNumber,
  isValidBranchCode,
  isValidEAN13,
  isValidSAPhone,
  isValidSARegNumber,
  isValidSAVatNumber,
  parseBoundedNumber,
  sanitizeText,
  validatePasswordPolicy,
} from '../shared/validators.ts';

describe('shared/money', () => {
  it('rounds half-up accurately to integer cents without float artefacts', () => {
    expect(roundHalfUpCents(10.005)).toBe(1001);
    expect(roundHalfUpCents(-10.005)).toBe(-1001);
    expect(roundHalfUpCents(0.01)).toBe(1);
    expect(roundHalfUpCents(19.995)).toBe(2000);
  });

  it('handles R0.01 items, 50% discount, and 3-decimal quantities accurately', () => {
    const pennyTotals = calcDocumentTotals({
      items: [{ id: '1', description: 'Washer', quantity: 3, unitPrice: 0.01, costPrice: 0.005 }],
      vatEnabled: true,
      discountPercent: 0,
    });
    expect(pennyTotals.subtotal).toBe(0.03);
    expect(pennyTotals.vatAmount).toBe(0); // 3 cents * 0.15 = 0.45 cents -> 0
    expect(pennyTotals.total).toBe(0.03);

    const fiftyOff = calcDocumentTotals({
      items: [{ id: '2', description: 'Kit', quantity: 1, unitPrice: 100.01, costPrice: 40 }],
      vatEnabled: true,
      discountPercent: 50,
    });
    // 10001 cents * 50% = 5001 discount -> 5000 afterDiscount -> 750 VAT -> 5750 total
    expect(fiftyOff.subtotal).toBe(100.01);
    expect(fiftyOff.discountAmount).toBe(50.01);
    expect(fiftyOff.afterDiscount).toBe(50);
    expect(fiftyOff.vatAmount).toBe(7.5);
    expect(fiftyOff.total).toBe(57.5);

    const fractionalQty = calcLineTotalsCents({
      quantity: 0.125,
      unitPrice: 200,
      costPrice: 100,
      discountPercent: 10,
    });
    expect(fractionalQty.grossCents).toBe(2500);
    expect(fractionalQty.lineDiscountCents).toBe(250);
    expect(fractionalQty.netCents).toBe(2250);
    expect(fractionalQty.costCents).toBe(1250);
  });

  it('computes partial payment balances cleanly', () => {
    const doc = {
      items: [{ id: '1', description: 'Router', quantity: 1, unitPrice: 1000, costPrice: 500 }],
      vatEnabled: true,
      discountPercent: 0,
      status: 'Partially Paid' as const,
      payments: [{ id: 'p1', amount: 400, method: 'EFT' as const, date: '2026-05-01', recordedBy: 'Owner' }],
    };
    const bal = getDocumentBalance(doc);
    expect(bal.total).toBe(1150);
    expect(bal.paidAmount).toBe(400);
    expect(bal.balanceDue).toBe(750);
  });

  it('formats ZAR deterministically with space grouping and dot decimal', () => {
    expect(formatZAR(0)).toBe('R 0.00');
    expect(formatZAR(12450)).toBe('R 12 450.00');
    expect(formatZAR(-1200.5)).toBe('-R 1 200.50');
    expect(formatZAR(999.995)).toBe('R 1 000.00');
    expect(formatZAR(12450, false)).toBe('R 12 450');
    expect(formatShortZAR(1_500_000)).toBe('R 1.5m');
    expect(formatShortZAR(12_500)).toBe('R 12.5k');
  });
});

describe('shared/dates (Africa/Johannesburg SAST)', () => {
  it('resolves SAST date correctly across the 00:30 SAST (22:30 UTC) boundary', () => {
    const utcNight = new Date('2026-06-15T22:30:00.000Z'); // 2026-06-16 00:30 SAST
    expect(getTodayISO(utcNight)).toBe('2026-06-16');
    expect(offsetDateISO(-1, utcNight)).toBe('2026-06-15');
  });

  it('validates real calendar dates and rejects impossible dates', () => {
    expect(isValidCalendarISODate('2026-02-28')).toBe(true);
    expect(isValidCalendarISODate('2026-02-29')).toBe(false);
    expect(isValidCalendarISODate('2026-13-45')).toBe(false);
    expect(isValidCalendarISODate('2024-02-29')).toBe(true);
    expect(formatDisplayDate('2026-04-27')).toBe('27 Apr 2026');
  });

  it('counts SA working days excluding weekends and 2026-2027 SA public holidays', () => {
    // 2026-04-02 (Thu), 03 (Good Friday), 04 (Sat), 05 (Sun), 06 (Family Day), 07 (Tue)
    expect(isSAWeekendOrHoliday('2026-04-03')).toEqual({ skip: true, holidayName: 'Good Friday' });
    expect(isSAWeekendOrHoliday('2026-04-06')).toEqual({ skip: true, holidayName: 'Family Day' });
    expect(countSAWorkingDays('2026-04-02', '2026-04-07')).toBe(2);
    expect(countSAWorkingDays('2026-04-03', '2026-04-06')).toBe(0);
  });
});

describe('shared/validators', () => {
  it('enforces password length and common-password rejection', () => {
    expect(validatePasswordPolicy('short123').ok).toBe(false);
    expect(validatePasswordPolicy('password123').ok).toBe(false);
    expect(validatePasswordPolicy('welcome123').ok).toBe(false);
    expect(validatePasswordPolicy('SolarPower#2026!').ok).toBe(true);
  });

  it('preserves punctuation like < and > without corrupting text', () => {
    expect(sanitizeText('R&D < 5 days & > 2h\u0000\u0007')).toBe('R&D < 5 days & > 2h');
  });

  it('rejects empty strings, null, booleans, and arrays in parseBoundedNumber', () => {
    expect(parseBoundedNumber('', 0, 100)).toBeNull();
    expect(parseBoundedNumber(null, 0, 100)).toBeNull();
    expect(parseBoundedNumber(false, 0, 100)).toBeNull();
    expect(parseBoundedNumber([], 0, 100)).toBeNull();
    expect(parseBoundedNumber('42.5', 0, 100)).toBe(42.5);
    expect(parseBoundedNumber(101, 0, 100)).toBeNull();
  });

  it('validates SA VAT, CIPC reg, phone, branch code, bank account, and EAN-13', () => {
    expect(isValidSAVatNumber('4190284751')).toBe(true);
    expect(isValidSAVatNumber('5190284751')).toBe(false);
    expect(isValidSARegNumber('2021/482910/07')).toBe(true);
    expect(isValidSARegNumber('2021-482910-07')).toBe(false);
    expect(isValidSAPhone('+27 81 268 3954')).toBe(true);
    expect(isValidSAPhone('0812683954')).toBe(true);
    expect(isValidSAPhone('123')).toBe(false);
    expect(isValidBranchCode('250655')).toBe(true);
    expect(isValidBranchCode('25065')).toBe(false);
    expect(isValidBankAccountNumber('62819402819')).toBe(true);
    expect(isValidBankAccountNumber('123')).toBe(false);
    expect(isValidEAN13('6009880123018')).toBe(true);
    expect(isValidEAN13('6009880123019')).toBe(false);
  });

  it('neutralises CSV formula injection cells', () => {
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
    expect(escapeCsvCell('\tcmd')).toBe("'\tcmd");
    expect(escapeCsvCell('Normal Customer')).toBe('Normal Customer');
  });
});
