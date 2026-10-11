import { describe, expect, it } from 'vitest';
import { isValidLocalDate, matchPreset, presetRange, rangeDays, validateRange } from './range';

describe('analytics date range', () => {
  it('builds presets anchored on the operating date (inclusive)', () => {
    expect(presetRange('7d', '2026-10-05')).toEqual({ from: '2026-09-29', to: '2026-10-05' });
    expect(presetRange('30d', '2026-10-05')).toEqual({ from: '2026-09-06', to: '2026-10-05' });
    // 2026-10-05 is a Monday; 2026-10-08 a Thursday
    expect(presetRange('week', '2026-10-05')).toEqual({ from: '2026-10-05', to: '2026-10-05' });
    expect(presetRange('week', '2026-10-08')).toEqual({ from: '2026-10-05', to: '2026-10-08' });
    expect(rangeDays(presetRange('7d', '2026-03-01'))).toBe(7);
    expect(rangeDays(presetRange('30d', '2026-03-01'))).toBe(30);
  });

  it('recognises the active preset or reports a custom range', () => {
    expect(matchPreset({ from: '2026-09-29', to: '2026-10-05' }, '2026-10-05')).toBe('7d');
    expect(matchPreset({ from: '2026-10-05', to: '2026-10-08' }, '2026-10-08')).toBe('week');
    expect(matchPreset({ from: '2026-10-01', to: '2026-10-03' }, '2026-10-05')).toBe('custom');
  });

  it('validates dates strictly', () => {
    expect(isValidLocalDate('2026-02-28')).toBe(true);
    expect(isValidLocalDate('2024-02-29')).toBe(true);
    expect(isValidLocalDate('2026-02-29')).toBe(false);
    expect(isValidLocalDate('2026-13-01')).toBe(false);
    expect(isValidLocalDate('05-10-2026')).toBe(false);
    expect(isValidLocalDate('')).toBe(false);
    expect(isValidLocalDate(null)).toBe(false);
  });

  it('rejects inverted, invalid and over-long ranges', () => {
    expect(validateRange({ from: '2026-10-01', to: '2026-10-05' })).toBeNull();
    expect(validateRange({ from: '2026-10-05', to: '2026-10-05' })).toBeNull();
    expect(validateRange({ from: '2026-10-06', to: '2026-10-05' })).toBe('order');
    expect(validateRange({ from: 'x', to: '2026-10-05' })).toBe('invalid');
    expect(validateRange({ from: '2024-01-01', to: '2026-10-05' })).toBe('tooLong');
    expect(validateRange({ from: '2025-01-01', to: '2026-01-02' })).toBeNull(); // 366 days apart
    expect(validateRange({ from: '2025-01-01', to: '2026-01-03' })).toBe('tooLong');
  });
});
