export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidMonth(monthStr: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) return false;
  const [, m] = monthStr.split('-').map(Number);
  return m >= 1 && m <= 12;
}

export function isValidTimeHHMM(timeStr: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(timeStr)) return false;
  const [h, m] = timeStr.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

export function computeWorkingHours(checkIn: string | null, checkOut: string | null): number {
  if (!checkIn || !checkOut || !isValidTimeHHMM(checkIn) || !isValidTimeHHMM(checkOut)) {
    return 0;
  }
  let diff = timeToMinutes(checkOut) - timeToMinutes(checkIn);
  if (diff < 0) diff += 24 * 60; // night shift rollover
  return round2(diff / 60);
}

export function getDaysInCalendarMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function enumerateDatesInclusive(startStr: string, endStr: string): string[] {
  const start = parseUtcDate(startStr);
  const end = parseUtcDate(endStr);
  const dates: string[] = [];
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    dates.push(formatUtcDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function daysBetweenInclusive(startStr: string, endStr: string): number {
  const start = parseUtcDate(startStr).getTime();
  const end = parseUtcDate(endStr).getTime();
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function addDaysIso(dateStr: string, days: number): string {
  const dt = parseUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatUtcDate(dt);
}

export function rangesOverlap(
  startA: string,
  endA: string | null,
  startB: string,
  endB: string | null
): boolean {
  const effEndA = endA || '9999-12-31';
  const effEndB = endB || '9999-12-31';
  return startA <= effEndB && startB <= effEndA;
}

export interface MonthlySlice {
  periodStart: string;
  periodEnd: string;
  occupiedDays: number;
  daysInMonth: number;
  amount: number;
  detail: string;
}

export function computeMonthlySlices(
  startStr: string,
  endStr: string,
  monthlyRate: number
): MonthlySlice[] {
  const slices: MonthlySlice[] = [];
  let cursor = parseUtcDate(startStr);
  const end = parseUtcDate(endStr);

  while (cursor.getTime() <= end.getTime()) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const daysInMonth = getDaysInCalendarMonth(year, month);
    const monthEnd = new Date(Date.UTC(year, month - 1, daysInMonth));
    const sliceEnd = monthEnd.getTime() < end.getTime() ? monthEnd : end;

    const sliceStartStr = formatUtcDate(cursor);
    const sliceEndStr = formatUtcDate(sliceEnd);
    const occupiedDays = daysBetweenInclusive(sliceStartStr, sliceEndStr);
    const amount = round2(monthlyRate * (occupiedDays / daysInMonth));
    const detail = `${occupiedDays}/${daysInMonth} days × Rs. ${monthlyRate.toFixed(2)} = Rs. ${amount.toFixed(2)}`;

    slices.push({
      periodStart: sliceStartStr,
      periodEnd: sliceEndStr,
      occupiedDays,
      daysInMonth,
      amount,
      detail,
    });

    const nextDay = new Date(sliceEnd.getTime());
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    cursor = nextDay;
  }

  return slices;
}

export type AttendanceStatusType =
  | 'present'
  | 'late'
  | 'absent'
  | 'half_day'
  | 'paid_leave'
  | 'unpaid_leave'
  | 'weekly_off'
  | 'holiday'
  | 'on_duty'
  | 'leave'
  | 'pending';

export function evaluateAttendanceStatus(params: {
  requestedStatus: AttendanceStatusType;
  checkIn: string | null;
  arrivalDeadline: string;
  graceMinutes: number;
}): { status: AttendanceStatusType; lateMinutes: number } {
  const { requestedStatus, checkIn, arrivalDeadline, graceMinutes } = params;

  const nonClockStatuses: AttendanceStatusType[] = [
    'absent',
    'half_day',
    'paid_leave',
    'unpaid_leave',
    'weekly_off',
    'holiday',
    'on_duty',
    'leave',
    'pending',
  ];

  if (nonClockStatuses.includes(requestedStatus)) {
    return { status: requestedStatus, lateMinutes: 0 };
  }

  if (checkIn && isValidTimeHHMM(checkIn)) {
    const checkInMins = timeToMinutes(checkIn);
    const cutoffMins = timeToMinutes(arrivalDeadline) + graceMinutes;
    if (checkInMins <= cutoffMins) {
      return { status: 'present', lateMinutes: 0 };
    }
    return { status: 'late', lateMinutes: checkInMins - cutoffMins };
  }

  return {
    status: requestedStatus === 'late' ? 'late' : 'present',
    lateMinutes: 0,
  };
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+@]/.test(str) || (/^-/.test(str) && !/^-\d+(\.\d+)?$/.test(str))) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\r\n') + '\r\n';
}
