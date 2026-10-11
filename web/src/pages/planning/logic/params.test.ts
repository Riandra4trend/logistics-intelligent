import { describe, expect, it } from 'vitest';
import {
  buildPlanCreate,
  DEFAULT_PARAMS_FORM,
  formFromParams,
  hasErrors,
  parseWholeNumber,
  serverFieldErrors,
  toPlanParams,
  validatePlanForm,
} from './params';

describe('plan params form', () => {
  it('defaults follow the contract', () => {
    expect(toPlanParams(DEFAULT_PARAMS_FORM)).toEqual({
      time_limit_s: 30,
      balance_workload: true,
      max_stops_per_route: null,
      use_territories: false,
      respect_restrictions: true,
      consolidate_same_address: true,
      solver: 'ortools',
    });
    expect(hasErrors(validatePlanForm(DEFAULT_PARAMS_FORM, null))).toBe(false);
  });

  it('parses whole numbers only', () => {
    expect(parseWholeNumber(' 45 ')).toBe(45);
    expect(parseWholeNumber('4.5')).toBeNull();
    expect(parseWholeNumber('-3')).toBeNull();
    expect(parseWholeNumber('')).toBeNull();
  });

  it('validates the time limit, max stops and the driver subset', () => {
    expect(validatePlanForm({ ...DEFAULT_PARAMS_FORM, timeLimit: '301' }, null).timeLimit).toBe('timeLimitRange');
    expect(validatePlanForm({ ...DEFAULT_PARAMS_FORM, timeLimit: '2' }, null).timeLimit).toBe('timeLimitRange');
    expect(validatePlanForm({ ...DEFAULT_PARAMS_FORM, timeLimit: '300' }, null).timeLimit).toBeUndefined();
    expect(validatePlanForm({ ...DEFAULT_PARAMS_FORM, maxStops: '0' }, null).maxStops).toBe('maxStopsRange');
    expect(validatePlanForm({ ...DEFAULT_PARAMS_FORM, maxStops: '25' }, null).maxStops).toBeUndefined();
    expect(validatePlanForm(DEFAULT_PARAMS_FORM, []).drivers).toBe('driversEmpty');
    expect(validatePlanForm(DEFAULT_PARAMS_FORM, ['d1']).drivers).toBeUndefined();
  });

  it('builds the POST /plans body', () => {
    const form = { ...DEFAULT_PARAMS_FORM, maxStops: '20', solver: 'pyvrp' as const, timeLimit: '60' };
    expect(buildPlanCreate({ depotId: 'd1', date: '2026-10-05', waveId: 'w1', form, driverIds: ['a', 'b'] })).toEqual({
      depot_id: 'd1',
      date: '2026-10-05',
      wave_id: 'w1',
      driver_ids: ['a', 'b'],
      params: { ...toPlanParams(DEFAULT_PARAMS_FORM), max_stops_per_route: 20, solver: 'pyvrp', time_limit_s: 60 },
    });
    const all = buildPlanCreate({ depotId: 'd1', date: '2026-10-05', waveId: null, form: DEFAULT_PARAMS_FORM, driverIds: null });
    expect(all).not.toHaveProperty('driver_ids');
    expect(all).not.toHaveProperty('wave_id');
  });

  it('prefills from an existing plan and ignores unknown values', () => {
    const form = formFromParams({ time_limit_s: 20, balance_workload: false, max_stops_per_route: 12, solver: 'pyvrp' });
    expect(form).toMatchObject({ timeLimit: '20', balanceWorkload: false, maxStops: '12', solver: 'pyvrp', respectRestrictions: true });
    expect(formFromParams(null)).toEqual(DEFAULT_PARAMS_FORM);
  });

  it('maps server field errors to form fields', () => {
    expect(serverFieldErrors({ 'params.time_limit_s': 'too big', 'driver_ids.0': 'unknown', other: 'x' })).toEqual({
      timeLimit: 'too big',
      drivers: 'unknown',
    });
  });
});
