import { describe, expect, it } from 'vitest';
import { NO_RISK_COLOR, RISK_COLORS, STOP_STATUS_COLORS, VEHICLE_STATUS_COLORS, riskColor, riskLevel, withAlpha } from './status';

describe('SLA risk → level / colour', () => {
  it('uses the thresholds < 0.3 low, 0.3–0.6 medium, ≥ 0.6 high', () => {
    expect(riskLevel(0)).toBe('low');
    expect(riskLevel(0.2999)).toBe('low');
    expect(riskLevel(0.3)).toBe('medium');
    expect(riskLevel(0.5999)).toBe('medium');
    expect(riskLevel(0.6)).toBe('high');
    expect(riskLevel(1)).toBe('high');
  });

  it('maps levels to the specified colours', () => {
    expect(riskColor(0.1)).toBe('#16a34a');
    expect(riskColor(0.45)).toBe('#f59e0b');
    expect(riskColor(0.85)).toBe('#dc2626');
    expect(RISK_COLORS).toEqual({ low: '#16a34a', medium: '#f59e0b', high: '#dc2626' });
  });

  it('has no level for missing scores', () => {
    expect(riskLevel(null)).toBeNull();
    expect(riskLevel(undefined)).toBeNull();
    expect(riskLevel(Number.NaN)).toBeNull();
    expect(riskColor(null)).toBe(NO_RISK_COLOR);
  });
});

describe('status palettes', () => {
  it('vehicle colours match the spec', () => {
    expect(VEHICLE_STATUS_COLORS).toEqual({
      idle: '#f59e0b',
      en_route: '#2563eb',
      at_stop: '#7c3aed',
      on_break: '#0891b2',
      offline: '#6b7280',
      off_duty: '#9ca3af',
    });
  });

  it('stop colours match the spec (cancelled/skipped share grey)', () => {
    expect(STOP_STATUS_COLORS.pending).toBe('#94a3b8');
    expect(STOP_STATUS_COLORS.en_route).toBe('#2563eb');
    expect(STOP_STATUS_COLORS.arrived).toBe('#7c3aed');
    expect(STOP_STATUS_COLORS.completed).toBe('#16a34a');
    expect(STOP_STATUS_COLORS.failed).toBe('#dc2626');
    expect(STOP_STATUS_COLORS.cancelled).toBe('#6b7280');
    expect(STOP_STATUS_COLORS.skipped).toBe('#6b7280');
  });

  it('withAlpha converts hex to rgba', () => {
    expect(withAlpha('#2563eb', 0.5)).toBe('rgba(37, 99, 235, 0.5)');
    expect(withAlpha('not-a-colour', 0.5)).toBe('not-a-colour');
  });
});
