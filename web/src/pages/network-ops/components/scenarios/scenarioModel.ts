// Network-design scenario builder model (LG-FR-111): pure helpers, no React (unit tested).
import type { ScenarioCreate } from '@/api/payloads';
import type { ID, LatLng, NetworkScenario, ScenarioResult } from '@/api/types';
import { isValidLatLng } from '@/lib/geo';

export type ScenarioKind = NetworkScenario['site_kind'];
export const SCENARIO_KINDS: ScenarioKind[] = ['dark_store', 'dc'];

/** What happens to an existing site in the scenario. */
export type SiteAction = { kind: 'keep' } | { kind: 'close' } | { kind: 'merge'; into: ID };

export interface NewSiteDraft {
  key: number;
  name: string;
  lat: string;
  lng: string;
  capacity: string;
  fixedCost: string;
}

export interface ScenarioDraft {
  name: string;
  siteKind: ScenarioKind;
  /** Only sites that do not stay as they are. */
  actions: Record<ID, SiteAction>;
  newSites: NewSiteDraft[];
  reach: string;
  chooseNew: boolean;
}

/** Server bounds (ScenarioIn): name ≤ 200, new-site name ≤ 120, reach 5..240 minutes. */
export const NAME_MAX = 200;
export const NEW_SITE_NAME_MAX = 120;
export const REACH_MIN = 5;
export const REACH_MAX = 240;

/** Typical reach per network level: a dark store promises minutes, a DC serves stores within an hour. */
export const DEFAULT_REACH: Record<ScenarioKind, number> = { dark_store: 20, dc: 60 };

export function emptyDraft(kind: ScenarioKind = 'dark_store'): ScenarioDraft {
  return { name: '', siteKind: kind, actions: {}, newSites: [], reach: String(DEFAULT_REACH[kind]), chooseNew: false };
}

/** '12,5' / '12.5' → 12.5; '' / junk → null. */
export function parseNum(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function draftPoint(s: Pick<NewSiteDraft, 'lat' | 'lng'>): LatLng | null {
  const lat = parseNum(s.lat);
  const lng = parseNum(s.lng);
  if (lat === null || lng === null) return null;
  const p = { lat, lng };
  return isValidLatLng(p) ? p : null;
}

export function actionOf(draft: ScenarioDraft, id: ID): SiteAction {
  return draft.actions[id] ?? { kind: 'keep' };
}

/** Sets one site's action; sites merged into a site that stops being kept fall back to "keep". */
export function setAction(draft: ScenarioDraft, id: ID, action: SiteAction): ScenarioDraft {
  const actions: Record<ID, SiteAction> = { ...draft.actions };
  if (action.kind === 'keep') delete actions[id];
  else actions[id] = action;
  if (action.kind !== 'keep') {
    for (const [other, a] of Object.entries(actions)) if (a.kind === 'merge' && a.into === id) delete actions[other];
  }
  return { ...draft, actions };
}

/** Error codes (the UI maps them to messages). */
export type ErrorCode = 'required' | 'tooLong' | 'reachRange' | 'noChanges' | 'location' | 'nonNegative' | 'integer';
export type NewSiteField = 'name' | 'location' | 'capacity' | 'fixedCost';

export interface DraftValidation {
  ok: boolean;
  errors: Partial<Record<'name' | 'reach' | 'changes', ErrorCode>>;
  /** NewSiteDraft.key → field errors. */
  sites: Record<number, Partial<Record<NewSiteField, ErrorCode>>>;
}

export function validateDraft(draft: ScenarioDraft): DraftValidation {
  const errors: DraftValidation['errors'] = {};
  const sites: DraftValidation['sites'] = {};
  const name = draft.name.trim();
  if (!name) errors.name = 'required';
  else if (name.length > NAME_MAX) errors.name = 'tooLong';
  const reach = parseNum(draft.reach);
  if (reach === null || !Number.isInteger(reach) || reach < REACH_MIN || reach > REACH_MAX) errors.reach = 'reachRange';
  for (const s of draft.newSites) {
    const e: Partial<Record<NewSiteField, ErrorCode>> = {};
    const n = s.name.trim();
    if (!n) e.name = 'required';
    else if (n.length > NEW_SITE_NAME_MAX) e.name = 'tooLong';
    if (!draftPoint(s)) e.location = 'location';
    if (s.capacity.trim() !== '') {
      const c = parseNum(s.capacity);
      if (c === null || c < 0) e.capacity = 'nonNegative';
    }
    if (s.fixedCost.trim() !== '') {
      const c = parseNum(s.fixedCost);
      if (c === null || c < 0) e.fixedCost = 'nonNegative';
      else if (!Number.isInteger(c)) e.fixedCost = 'integer';
    }
    if (Object.keys(e).length > 0) sites[s.key] = e;
  }
  if (Object.keys(draft.actions).length === 0 && draft.newSites.length === 0) errors.changes = 'noChanges';
  return { ok: Object.keys(errors).length === 0 && Object.keys(sites).length === 0, errors, sites };
}

/** Draft → POST /network/scenarios body. Call only after validateDraft(...).ok. */
export function toCreateBody(draft: ScenarioDraft): ScenarioCreate {
  const close_site_ids: ID[] = [];
  const merge: { from_site_id: ID; into_site_id: ID }[] = [];
  for (const [id, a] of Object.entries(draft.actions)) {
    if (a.kind === 'close') close_site_ids.push(id);
    else if (a.kind === 'merge') merge.push({ from_site_id: id, into_site_id: a.into });
  }
  const open_sites = draft.newSites.map((s) => {
    const capacity = parseNum(s.capacity);
    const fixed = parseNum(s.fixedCost);
    return {
      name: s.name.trim(),
      location: draftPoint(s) as LatLng,
      ...(capacity !== null ? { capacity } : {}),
      ...(fixed !== null ? { fixed_cost_per_day: Math.round(fixed) } : {}),
    };
  });
  return {
    name: draft.name.trim(),
    site_kind: draft.siteKind,
    params: {
      open_sites,
      close_site_ids,
      merge,
      reach_minutes: Math.round(parseNum(draft.reach) ?? DEFAULT_REACH[draft.siteKind]),
      let_optimizer_choose: draft.chooseNew && open_sites.length > 0,
    },
  };
}

// ---- results ------------------------------------------------------------------------------------------

export type SiteOutcome = 'kept' | 'closed' | 'merged' | 'opened' | 'notOpened' | 'unused';

export interface SiteComparison {
  key: string;
  siteId: ID | null;
  name: string;
  location: LatLng;
  isNew: boolean;
  outcome: SiteOutcome;
  /** Merge target (outcome 'merged'). */
  mergedInto: ID | null;
  baselineDemand: number | null;
  resultDemand: number | null;
  baselineUtilization: number | null;
  resultUtilization: number | null;
}

type ResultSite = ScenarioResult['sites'][number];

/**
 * Baseline and scenario sites side by side. Existing sites match on site_id, new sites (site_id
 * null) on name. A baseline site missing from the scenario result was closed or merged (params).
 */
export function compareSites(scenario: NetworkScenario): SiteComparison[] {
  const base = scenario.baseline?.sites ?? [];
  const res = scenario.result?.sites ?? [];
  const closed = new Set(scenario.params.close_site_ids);
  const mergedInto = new Map(scenario.params.merge.map((m) => [m.from_site_id, m.into_site_id]));
  const keyOf = (s: ResultSite) => (s.site_id ? `id:${s.site_id}` : `new:${s.name}`);
  const resByKey = new Map(res.map((s) => [keyOf(s), s]));
  const out: SiteComparison[] = [];
  const seen = new Set<string>();

  for (const b of base) {
    const key = keyOf(b);
    seen.add(key);
    const r = resByKey.get(key);
    const id = b.site_id;
    let outcome: SiteOutcome;
    if (id && mergedInto.has(id)) outcome = 'merged';
    else if (id && closed.has(id)) outcome = 'closed';
    else if (!r) outcome = 'closed';
    else outcome = r.open ? 'kept' : 'closed';
    out.push({
      key,
      siteId: id,
      name: b.name,
      location: (r ?? b).location,
      isNew: false,
      outcome,
      mergedInto: id ? (mergedInto.get(id) ?? null) : null,
      baselineDemand: b.assigned_demand,
      resultDemand: r ? r.assigned_demand : outcome === 'kept' ? null : 0,
      baselineUtilization: b.utilization,
      resultUtilization: r ? r.utilization : null,
    });
  }
  for (const r of res) {
    const key = keyOf(r);
    if (seen.has(key)) continue;
    seen.add(key);
    const isNew = r.site_id === null;
    out.push({
      key,
      siteId: r.site_id,
      name: r.name,
      location: r.location,
      isNew,
      outcome: isNew ? (r.open ? 'opened' : 'notOpened') : r.open ? 'kept' : 'unused',
      mergedInto: null,
      baselineDemand: null,
      resultDemand: r.assigned_demand,
      baselineUtilization: null,
      resultUtilization: r.utilization,
    });
  }
  return out;
}

/** demand_within_minutes_pct is a percentage (0..100); service_level a ratio (0..1). */
export const pctToRatio = (pct: number | null | undefined) => (pct === null || pct === undefined || Number.isNaN(pct) ? null : pct / 100);
