// Pure selection rules for waves, plans and shifts on the planning board.
import type { Plan, Shift, Wave } from '@/api/types';
import { PLAN_STATUS_COLORS } from '@/lib/status';

/**
 * Wave status colours. status.ts has no wave map, so wave states reuse the plan palette with the
 * same meaning (open = waiting, planning = solver running, planned = draft ready, published, closed).
 */
export const WAVE_STATUS_COLORS: Record<Wave['status'], string> = {
  open: PLAN_STATUS_COLORS.queued,
  planning: PLAN_STATUS_COLORS.running,
  planned: PLAN_STATUS_COLORS.completed,
  published: PLAN_STATUS_COLORS.published,
  closed: PLAN_STATUS_COLORS.discarded,
};

/** Shift states that count as "driver available today". */
export const ON_SHIFT_STATUSES: readonly Shift['status'][] = ['scheduled', 'on_duty', 'on_break'];

export function sortWaves(waves: readonly Wave[] | null | undefined): Wave[] {
  return [...(waves ?? [])].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || a.name.localeCompare(b.name));
}

/** Default wave: the first one still to be planned / published, else the last of the day. */
export function pickDefaultWave(waves: readonly Wave[]): Wave | null {
  if (waves.length === 0) return null;
  return waves.find((w) => w.status === 'open' || w.status === 'planning' || w.status === 'planned') ?? waves[waves.length - 1];
}

/** Plans of a wave, newest first. */
export function plansOfWave(plans: readonly Plan[] | null | undefined, waveId: string | null | undefined): Plan[] {
  if (!waveId) return [];
  return (plans ?? [])
    .filter((p) => p.wave_id === waveId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/**
 * Plan shown for a wave: a plan still being computed (the wave's `plan_id` only moves to it once the
 * solver finishes), else the wave's own `plan_id`, else its newest optimizer plan that is not
 * discarded, else its newest plan of any kind. `wavePlans` is newest first (plansOfWave).
 */
export function pickDefaultPlanId(wave: Pick<Wave, 'plan_id'> | null | undefined, wavePlans: readonly Plan[]): string | null {
  const active = wavePlans.find((p) => p.status === 'queued' || p.status === 'running');
  if (active) return active.id;
  if (wave?.plan_id) return wave.plan_id;
  const live = wavePlans.find((p) => p.source === 'optimizer' && p.status !== 'discarded');
  return live?.id ?? wavePlans[0]?.id ?? null;
}

/** Plans that can be compared in shadow planning (metrics present), newest first. */
export function comparablePlans(plans: readonly Plan[] | null | undefined): Plan[] {
  return (plans ?? [])
    .filter((p) => p.metrics !== null && p.metrics !== undefined)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Shadow-planning side B for a given A: newest manual plan, else the newest other plan. */
export function pickCompareB(plans: readonly Plan[], a: string | null): string | null {
  const rest = plans.filter((p) => p.id !== a);
  return (rest.find((p) => p.source === 'manual') ?? rest[0])?.id ?? null;
}

/**
 * Default shadow-planning pair: A = newest optimizer plan that is not discarded (else the newest
 * plan), B = pickCompareB. Either side is null when there is nothing to pick.
 */
export function defaultComparePair(plans: readonly Plan[]): { a: string | null; b: string | null } {
  const a = (plans.find((p) => p.source === 'optimizer' && p.status !== 'discarded') ?? plans[0])?.id ?? null;
  return { a, b: pickCompareB(plans, a) };
}

/** Drivers available for planning (one entry per driver, earliest shift first). */
export function shiftsOnDuty(shifts: readonly Shift[] | null | undefined): Shift[] {
  const seen = new Set<string>();
  return [...(shifts ?? [])]
    .filter((s) => ON_SHIFT_STATUSES.includes(s.status))
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || a.driver_name.localeCompare(b.driver_name))
    .filter((s) => {
      if (seen.has(s.driver_id)) return false;
      seen.add(s.driver_id);
      return true;
    });
}
