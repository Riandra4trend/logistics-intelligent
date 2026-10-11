import { describe, expect, it } from 'vitest';
import type { NetworkScenario } from '@/api/types';
import { compareSites, emptyDraft, pctToRatio, setAction, toCreateBody, validateDraft, type ScenarioDraft } from './scenarioModel';

const site = (key: number, over: Partial<ScenarioDraft['newSites'][number]> = {}) => ({
  key,
  name: `DS baru ${key}`,
  lat: '-6.9',
  lng: '107.6',
  capacity: '',
  fixedCost: '',
  ...over,
});

describe('scenario draft', () => {
  it('requires a name, a reach in range and at least one change', () => {
    const v = validateDraft({ ...emptyDraft(), reach: '3' });
    expect(v.ok).toBe(false);
    expect(v.errors).toEqual({ name: 'required', reach: 'reachRange', changes: 'noChanges' });
  });

  it('validates new sites (location, non-negative capacity, whole-rupiah fixed cost)', () => {
    const draft: ScenarioDraft = {
      ...emptyDraft(),
      name: 'Uji',
      newSites: [site(1, { lat: '95' }), site(2, { capacity: '-1', fixedCost: '10.5' }), site(3, { name: ' ' })],
    };
    const v = validateDraft(draft);
    expect(v.sites[1]).toEqual({ location: 'location' });
    expect(v.sites[2]).toEqual({ capacity: 'nonNegative', fixedCost: 'integer' });
    expect(v.sites[3]).toEqual({ name: 'required' });
    expect(v.errors.changes).toBeUndefined();
  });

  it('merging into a site that is then closed falls back to keep', () => {
    let d = emptyDraft();
    d = setAction(d, 'a', { kind: 'merge', into: 'b' });
    expect(d.actions).toEqual({ a: { kind: 'merge', into: 'b' } });
    d = setAction(d, 'b', { kind: 'close' });
    expect(d.actions).toEqual({ b: { kind: 'close' } });
    d = setAction(d, 'b', { kind: 'keep' });
    expect(d.actions).toEqual({});
  });

  it('builds the POST /network/scenarios body', () => {
    let d: ScenarioDraft = { ...emptyDraft('dc'), name: '  Gabung DC  ', newSites: [site(7, { capacity: '500', fixedCost: '1500000', lat: '-6,91' })], chooseNew: true };
    d = setAction(d, 's1', { kind: 'close' });
    d = setAction(d, 's2', { kind: 'merge', into: 's3' });
    expect(validateDraft(d).ok).toBe(true);
    expect(toCreateBody(d)).toEqual({
      name: 'Gabung DC',
      site_kind: 'dc',
      params: {
        open_sites: [{ name: 'DS baru 7', location: { lat: -6.91, lng: 107.6 }, capacity: 500, fixed_cost_per_day: 1500000 }],
        close_site_ids: ['s1'],
        merge: [{ from_site_id: 's2', into_site_id: 's3' }],
        reach_minutes: 60,
        let_optimizer_choose: true,
      },
    });
  });

  it('never asks the optimizer to choose when there is no new site', () => {
    const d = setAction({ ...emptyDraft(), name: 'x', chooseNew: true }, 's1', { kind: 'close' });
    expect(toCreateBody(d).params.let_optimizer_choose).toBe(false);
  });
});

describe('scenario results', () => {
  const base = (over: Partial<NetworkScenario> = {}): NetworkScenario => ({
    id: 'sc',
    name: 'x',
    site_kind: 'dark_store',
    status: 'completed',
    params: { open_sites: [], close_site_ids: [], merge: [], reach_minutes: 20, let_optimizer_choose: false },
    baseline: null,
    result: null,
    explanation: null,
    explanation_source: null,
    error: null,
    created_at: '2026-10-05T01:00:00Z',
    ...over,
  });
  const loc = { lat: -6.9, lng: 107.6 };
  const res = (sites: NonNullable<NetworkScenario['result']>['sites']) => ({
    total_cost: 1, transport_cost: 1, fixed_cost: 0, demand_within_minutes_pct: 100, service_level: 1, avg_minutes: 7, sites,
  });

  it('marks closed, merged, kept and new sites; closed sites may be missing from the result', () => {
    const s = base({
      params: { open_sites: [{ name: 'NEW', location: loc }], close_site_ids: ['a'], merge: [{ from_site_id: 'b', into_site_id: 'c' }], reach_minutes: 20, let_optimizer_choose: true },
      baseline: res([
        { site_id: 'a', name: 'A', location: loc, open: true, assigned_demand: 10, utilization: 0.1 },
        { site_id: 'b', name: 'B', location: loc, open: true, assigned_demand: 20, utilization: 0.2 },
        { site_id: 'c', name: 'C', location: loc, open: true, assigned_demand: 30, utilization: 0.3 },
      ]),
      result: res([
        { site_id: 'c', name: 'C', location: loc, open: true, assigned_demand: 55, utilization: 0.4 },
        { site_id: null, name: 'NEW', location: loc, open: false, assigned_demand: 0, utilization: null },
      ]),
    });
    const rows = compareSites(s);
    expect(rows.map((r) => [r.name, r.outcome, r.resultDemand])).toEqual([
      ['A', 'closed', 0],
      ['B', 'merged', 0],
      ['C', 'kept', 55],
      ['NEW', 'notOpened', 0],
    ]);
    expect(rows[1].mergedInto).toBe('c');
    expect(rows[3].isNew).toBe(true);
  });

  it('reads demand_within_minutes_pct as a percentage', () => {
    expect(pctToRatio(82.5)).toBeCloseTo(0.825);
    expect(pctToRatio(null)).toBeNull();
  });
});
