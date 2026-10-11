import { describe, expect, it } from 'vitest';
import { dateRange, diffDays, isValidTimeZone, minutesBetween, parseLocalTime, secondsSince, zonedParts } from './time';
import { formatKm, formatMinutes, formatNumber, formatRelative, formatVolume, formatWeight, createFormatters } from './format';
import { categoricalColor, utilizationColor } from './status';

describe('time helpers', () => {
  it('builds inclusive date ranges and differences', () => {
    expect(dateRange('2026-10-30', '2026-11-02')).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
    expect(dateRange('2026-10-05', '2026-10-04')).toEqual([]);
    expect(diffDays('2026-10-01', '2026-10-08')).toBe(7);
  });

  it('parses LocalTime strictly', () => {
    expect(parseLocalTime('07:30')).toEqual({ hour: 7, minute: 30 });
    expect(parseLocalTime('24:00')).toBeNull();
    expect(parseLocalTime('7:5')).toBeNull();
  });

  it('computes elapsed seconds / minutes and tolerates missing values', () => {
    const now = Date.parse('2026-10-05T01:00:30Z');
    expect(secondsSince('2026-10-05T01:00:00Z', now)).toBe(30);
    expect(secondsSince('2026-10-05T02:00:00Z', now)).toBe(0); // never negative (clock skew)
    expect(secondsSince(null, now)).toBeNull();
    expect(minutesBetween('2026-10-05T01:00:00Z', '2026-10-05T01:45:00Z')).toBe(45);
    expect(minutesBetween('2026-10-05T01:45:00Z', '2026-10-05T01:00:00Z')).toBe(-45);
    expect(minutesBetween(undefined, '2026-10-05T01:00:00Z')).toBeNull();
  });

  it('knows weekdays in the zone', () => {
    // 2026-10-04T18:00Z is Monday 01:00 in Jakarta but still Sunday in UTC
    expect(zonedParts(new Date('2026-10-04T18:00:00Z'), 'Asia/Jakarta').weekday).toBe('mon');
    expect(zonedParts(new Date('2026-10-04T18:00:00Z'), 'UTC').weekday).toBe('sun');
    expect(isValidTimeZone('Asia/Makassar')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('format helpers', () => {
  it('formats units per locale', () => {
    expect(formatKm(12.345, 'id')).toBe('12,3 km');
    expect(formatKm(12.345, 'en', 2)).toBe('12.35 km');
    expect(formatWeight(2.5, 'en')).toBe('2.5 kg');
    expect(formatWeight(250, 'en')).toBe('250 kg');
    expect(formatVolume(0.012, 'en')).toBe('0.012 m³');
    expect(formatMinutes(90, 'id')).toBe('1 j 30 m');
    expect(formatNumber(1234567, 'id')).toBe('1.234.567');
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
  });

  it('formats relative times', () => {
    const now = Date.parse('2026-10-05T01:00:00Z');
    expect(formatRelative('2026-10-05T00:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(formatRelative('2026-10-05T03:00:00Z', 'en', now)).toBe('in 2 hours');
  });

  it('binds formatters to a locale and zone', () => {
    const f = createFormatters('en', 'Asia/Makassar');
    expect(f.time('2026-10-05T00:00:00Z')).toBe('08:00');
    expect(f.timeRange('2026-10-05T00:00:00Z', '2026-10-05T00:30:00Z')).toBe('08:00–08:30');
    expect(f.percent(0.5)).toBe('50%');
  });
});

describe('status helpers', () => {
  it('colours utilisation by threshold', () => {
    expect(utilizationColor(0.5)).toBe('#2563eb');
    expect(utilizationColor(0.9)).toBe('#f59e0b');
    expect(utilizationColor(1.2)).toBe('#dc2626');
  });

  it('cycles categorical colours for any index', () => {
    expect(categoricalColor(0)).toBe(categoricalColor(16));
    expect(categoricalColor(-1)).toBe(categoricalColor(15));
  });
});
