import { describe, expect, it } from 'vitest';
import type { MetricsSummary } from '@/api/types';
import { delta, deltaTone, signed } from './compare';
import { REPORT_METRICS, reportClipboardText, toParagraphs } from './weekly';

describe('weekly report text', () => {
  it('splits paragraphs on blank lines and keeps single newlines inside a paragraph', () => {
    expect(toParagraphs('Satu.\r\n\r\nDua\nbaris kedua.\n\n\n  Tiga.  ')).toEqual(['Satu.', 'Dua\nbaris kedua.', 'Tiga.']);
    expect(toParagraphs('')).toEqual([]);
    expect(toParagraphs(null)).toEqual([]);
    expect(toParagraphs('   \n\n  ')).toEqual([]);
  });

  it('builds a plain-text clipboard export with heading, narrative and bullets', () => {
    expect(reportClipboardText('A.\n\nB.', [' Naik 3% ', '', 'Turun'], 'Minggu 1')).toBe('Minggu 1\n\nA.\n\nB.\n\n- Naik 3%\n- Turun');
    expect(reportClipboardText('', [], undefined)).toBe('');
    expect(reportClipboardText('Hanya teks.', [])).toBe('Hanya teks.');
  });

  it('reads every report metric from a summary (null stays null)', () => {
    const m = {
      orders: 10, delivered: 8, failed: 1, late: 2, on_time_rate: null, avg_delivery_time_min: 30,
      deliveries_per_driver_shift: 4, driver_utilization: 0.8, total_distance_km: 50, km_per_delivery: 6.25,
      route_efficiency: 1.1, total_cost: 1000, cost_per_delivery: 125,
    } as MetricsSummary;
    const values = Object.fromEntries(REPORT_METRICS.map((r) => [r.key, r.get(m)]));
    expect(values.onTimeRate).toBeNull();
    expect(values.costPerDelivery).toBe(125);
    expect(new Set(REPORT_METRICS.map((r) => r.key)).size).toBe(REPORT_METRICS.length);
  });
});

describe('comparison helpers', () => {
  it('computes deltas only when both values exist', () => {
    expect(delta(10, 12)).toBe(2);
    expect(delta(null, 12)).toBeNull();
    expect(delta(10, undefined)).toBeNull();
    expect(delta(Number.POSITIVE_INFINITY, 1)).toBeNull();
  });

  it('colours a delta by the improvement direction', () => {
    expect(deltaTone(-3, 'lower')).toBe('good');
    expect(deltaTone(3, 'lower')).toBe('bad');
    expect(deltaTone(3, 'higher')).toBe('good');
    expect(deltaTone(-3, 'higher')).toBe('bad');
    expect(deltaTone(3, 'neutral')).toBe('neutral');
    expect(deltaTone(0, 'lower')).toBe('neutral');
    expect(deltaTone(null, 'lower')).toBe('neutral');
  });

  it('formats signed values with a true minus sign', () => {
    const fmt = (n: number) => String(n);
    expect(signed(5, fmt)).toBe('+5');
    expect(signed(-5, fmt)).toBe('−5');
    expect(signed(0, fmt)).toBe('0');
    expect(signed(null, fmt)).toBe('–');
  });
});
