import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatDateTime,
  formatDistance,
  formatDuration,
  formatIDR,
  formatIDRDelta,
  formatLocalDate,
  formatPercent,
  formatTime,
  formatTimeRange,
} from './format';
import {
  addDays,
  dateTimeLocalInputToIso,
  isoToDateTimeLocalInput,
  isoToLocalDate,
  isoToLocalTime,
  startOfWeek,
  todayInTz,
  tzOffsetMinutes,
  weekdayOf,
  zonedToIso,
} from './time';

// Intl uses U+00A0 (no-break space) between "Rp" and the amount.
const nbsp = (s: string) => s.replace(/ /g, ' ');

describe('IDR formatting', () => {
  it('formats integer rupiah with id-ID grouping and no decimals', () => {
    expect(nbsp(formatIDR(1250000))).toBe('Rp 1.250.000');
    expect(nbsp(formatIDR(0))).toBe('Rp 0');
    expect(nbsp(formatIDR(999.6))).toBe('Rp 1.000');
  });

  it('formats negative values and deltas', () => {
    expect(nbsp(formatIDR(-15000))).toBe('-Rp 15.000');
    expect(nbsp(formatIDRDelta(12000))).toBe('+Rp 12.000');
    expect(nbsp(formatIDRDelta(-3000))).toBe('−Rp 3.000');
  });

  it('returns an em dash for missing values', () => {
    expect(formatIDR(null)).toBe('–');
    expect(formatIDR(undefined)).toBe('–');
    expect(formatIDR(Number.NaN)).toBe('–');
  });
});

describe('number helpers', () => {
  it('percent per locale', () => {
    expect(formatPercent(0.875, 'en', 1)).toBe('87.5%');
    expect(formatPercent(0.875, 'id', 1)).toBe('87,5%');
    expect(formatPercent(null)).toBe('–');
  });

  it('distance and duration', () => {
    expect(formatDistance(850, 'en')).toBe('850 m');
    expect(formatDistance(12345, 'en')).toBe('12.3 km');
    expect(formatDistance(12345, 'id')).toBe('12,3 km');
    expect(formatDuration(3900, 'id')).toBe('1 j 05 m');
    expect(formatDuration(3900, 'en')).toBe('1 h 05 m');
    expect(formatDuration(45 * 60, 'en')).toBe('45 m');
    expect(formatAge(30, 'id')).toBe('30 dtk');
    expect(formatAge(185, 'en')).toBe('3 min');
  });
});

describe('time-zone rendering', () => {
  const iso = '2026-10-05T01:30:00Z'; // 08:30 WIB (UTC+7), 09:30 WITA (UTC+8), 10:30 WIT (UTC+9)

  it('renders the same instant in the depot time zone, not the browser zone', () => {
    expect(formatTime(iso, 'Asia/Jakarta', 'id')).toBe('08:30');
    expect(formatTime(iso, 'Asia/Makassar', 'id')).toBe('09:30');
    expect(formatTime(iso, 'Asia/Jayapura', 'en')).toBe('10:30');
  });

  it('crosses midnight correctly for date-time and ranges', () => {
    const late = '2026-10-04T17:30:00Z'; // 00:30 on 5 Oct in Jakarta
    expect(isoToLocalDate(late, 'Asia/Jakarta')).toBe('2026-10-05');
    expect(isoToLocalDate(late, 'UTC')).toBe('2026-10-04');
    expect(formatTimeRange('2026-10-05T01:00:00Z', '2026-10-05T02:00:00Z', 'Asia/Jakarta', 'en')).toBe('08:00–09:00');
    expect(formatDateTime(late, 'Asia/Jakarta', 'en')).toMatch(/5 Oct( 2026)? 00:30/);
  });

  it('converts wall-clock depot time to UTC ISO (zonedToIso) and back', () => {
    expect(zonedToIso('2026-10-05', '07:30', 'Asia/Jakarta')).toBe('2026-10-05T00:30:00Z');
    expect(zonedToIso('2026-10-05', '00:15', 'Asia/Jakarta')).toBe('2026-10-04T17:15:00Z');
    expect(isoToLocalTime('2026-10-05T00:30:00Z', 'Asia/Jakarta')).toBe('07:30');
    expect(dateTimeLocalInputToIso('2026-10-05T07:30', 'Asia/Makassar')).toBe('2026-10-04T23:30:00Z');
    expect(isoToDateTimeLocalInput('2026-10-04T23:30:00Z', 'Asia/Makassar')).toBe('2026-10-05T07:30');
  });

  it('handles DST zones with the two-pass offset resolution', () => {
    // Europe/Amsterdam is UTC+2 in summer, UTC+1 in winter
    expect(zonedToIso('2026-07-01', '12:00', 'Europe/Amsterdam')).toBe('2026-07-01T10:00:00Z');
    expect(zonedToIso('2026-12-01', '12:00', 'Europe/Amsterdam')).toBe('2026-12-01T11:00:00Z');
  });

  it('computes zone offsets and today in a zone', () => {
    expect(tzOffsetMinutes(new Date('2026-10-05T00:00:00Z'), 'Asia/Jakarta')).toBe(420);
    expect(todayInTz('Asia/Jakarta', new Date('2026-10-04T18:00:00Z'))).toBe('2026-10-05');
    expect(todayInTz('UTC', new Date('2026-10-04T18:00:00Z'))).toBe('2026-10-04');
  });

  it('LocalDate helpers are zone-independent', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekdayOf('2026-10-05')).toBe('mon');
    expect(startOfWeek('2026-10-08')).toBe('2026-10-05');
    expect(formatLocalDate('2026-10-05', 'en')).toBe('5 Oct 2026');
  });

  it('falls back to Asia/Jakarta for an invalid zone instead of throwing', () => {
    expect(formatTime(iso, 'Not/AZone', 'id')).toBe('08:30');
  });
});
