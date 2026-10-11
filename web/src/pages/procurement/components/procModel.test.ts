import { describe, expect, it } from 'vitest';
import { policy } from '@/test/fixtures';
import {
  eventCurve,
  formatMultiplier,
  offsetLabel,
  parseEventKey,
  policyToForm,
  validatePolicyForm,
  weightPartLabel,
  weightTone,
} from './procModel';

describe('weights', () => {
  it('formats multipliers per locale and colours them', () => {
    expect(formatMultiplier(1.3, 'id')).toBe('×1,30');
    expect(formatMultiplier(1.3, 'en')).toBe('×1.30');
    expect(weightTone(1.2)).toContain('green');
    expect(weightTone(0.8)).toContain('red');
    expect(weightTone(1.01)).toContain('slate');
  });

  it('parses event keys and labels offsets the Indonesian way (H-3, H, H+2)', () => {
    expect(parseEventKey('lebaran:-3')).toEqual({ event: 'lebaran', offset: -3 });
    expect(parseEventKey('cuti_bersama:0')).toEqual({ event: 'cuti_bersama', offset: 0 });
    expect(parseEventKey('promo_1212')).toEqual({ event: 'promo_1212', offset: 0 });
    expect([offsetLabel(-3), offsetLabel(0), offsetLabel(2)]).toEqual(['H-3', 'H', 'H+2']);
  });

  it('builds an event curve sorted by offset', () => {
    const items = [
      { factor: 'event', key: 'lebaran:2' },
      { factor: 'event', key: 'nataru:-1' },
      { factor: 'event', key: 'lebaran:-14' },
      { factor: 'dow', key: 'sat' },
      { factor: 'event', key: 'lebaran:0' },
    ];
    expect(eventCurve(items, 'lebaran').map((i) => i.key)).toEqual(['lebaran:-14', 'lebaran:0', 'lebaran:2']);
  });

  it('names weight parts', () => {
    const t = (k: string) => k;
    const tOr = (k: string, fallback: string) => (k.startsWith('enum.event.') ? 'Lebaran' : k.startsWith('enum.weekday.') ? 'Sabtu' : fallback);
    expect(weightPartLabel({ factor: 'dow', key: 'sat' }, t as never, tOr)).toBe('Sabtu');
    expect(weightPartLabel({ factor: 'event', key: 'lebaran:-3' }, t as never, tOr)).toBe('Lebaran H-3');
    expect(weightPartLabel({ factor: 'payday', key: 'payday' }, t as never, tOr)).toBe('proc.common.payday');
  });
});

describe('policy form', () => {
  it('round-trips the policy (percent inputs back to ratios)', () => {
    const { errors, body } = validatePolicyForm(policyToForm(policy));
    expect(errors).toEqual({});
    expect(body?.risk_thresholds).toEqual(policy.risk_thresholds);
    expect(body?.service_level).toBeCloseTo(0.95);
    expect(body?.hysteresis).toBeCloseTo(0.05);
    expect(body?.emergency_lead_hours).toEqual({ store: 12, dark_store: 3 });
    expect(body?.trading_hours).toEqual(policy.trading_hours);
    expect(body?.sourcing_level).toBe(2);
  });

  it('rejects a warning threshold above the critical one and closing before opening', () => {
    const form = policyToForm(policy);
    form.thresholds.A = { critical: '30', warning: '40' };
    form.store_close = '06:00';
    form.risk_interval_minutes = '2';
    const { errors, body } = validatePolicyForm(form);
    expect(body).toBeNull();
    expect(errors['th.A.warning']).toBe('proc.form.errWarnBelowCritical');
    expect(errors.store_close).toBe('proc.form.errCloseAfterOpen');
    expect(errors.risk_interval_minutes).toBe('proc.form.errRange');
  });
});
