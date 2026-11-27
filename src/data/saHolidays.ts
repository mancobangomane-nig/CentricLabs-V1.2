// Official South African Public Holidays (Public Holidays Act 36 of 1994) for 2026-2027
export const SA_PUBLIC_HOLIDAYS: Record<string, string> = {
  // 2026
  '2026-01-01': "New Year's Day",
  '2026-03-21': 'Human Rights Day',
  '2026-04-03': 'Good Friday',
  '2026-04-06': 'Family Day',
  '2026-04-27': 'Freedom Day',
  '2026-05-01': "Workers' Day",
  '2026-06-16': 'Youth Day',
  '2026-08-09': "National Women's Day",
  '2026-08-10': "National Women's Day (Observed)",
  '2026-09-24': 'Heritage Day',
  '2026-12-16': 'Day of Reconciliation',
  '2026-12-25': 'Christmas Day',
  '2026-12-26': 'Day of Goodwill',
  // 2027
  '2027-01-01': "New Year's Day",
  '2027-03-21': 'Human Rights Day',
  '2027-03-22': 'Human Rights Day (Observed)',
  '2027-03-26': 'Good Friday',
  '2027-03-29': 'Family Day',
  '2027-04-27': 'Freedom Day',
  '2027-05-01': "Workers' Day",
  '2027-06-16': 'Youth Day',
  '2027-08-09': "National Women's Day",
  '2027-09-24': 'Heritage Day',
  '2027-12-16': 'Day of Reconciliation',
  '2027-12-25': 'Christmas Day',
  '2027-12-26': 'Day of Goodwill',
  '2027-12-27': 'Day of Goodwill (Observed)',
};

export const BCEA_ENTITLEMENTS = {
  annualDaysPerYear: 15, // 15 working days (5-day week) or 21 consecutive days
  sickDaysPer36Months: 30, // 30 days in a 36-month cycle
  familyDaysPerYear: 3, // 3 days per annual leave cycle
} as const;
