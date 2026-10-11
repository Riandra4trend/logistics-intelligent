// "Plan wave" dialog: PlanParams form state, validation and the POST /plans body (pure).
import type { PlanCreate } from '@/api/payloads';
import type { ID, LocalDate, PlanParams } from '@/api/types';

export type Solver = NonNullable<PlanParams['solver']>;
export const SOLVERS: readonly Solver[] = ['ortools', 'pyvrp'];

/** Contract: default 30 s, max 300 s. The server also rejects values below 3 s. */
export const TIME_LIMIT_DEFAULT = 30;
export const TIME_LIMIT_MIN = 3;
export const TIME_LIMIT_MAX = 300;
/** Server-side bound for max_stops_per_route. */
export const MAX_STOPS_LIMIT = 1000;

export interface PlanParamsForm {
  /** Text of the number inputs ('' = not set). */
  timeLimit: string;
  maxStops: string;
  balanceWorkload: boolean;
  useTerritories: boolean;
  respectRestrictions: boolean;
  consolidateSameAddress: boolean;
  solver: Solver;
}

/** PlanParams defaults from the contract. */
export const DEFAULT_PARAMS_FORM: PlanParamsForm = {
  timeLimit: String(TIME_LIMIT_DEFAULT),
  maxStops: '',
  balanceWorkload: true,
  useTerritories: false,
  respectRestrictions: true,
  consolidateSameAddress: true,
  solver: 'ortools',
};

export type ParamsFormError = 'timeLimitRange' | 'maxStopsRange' | 'driversEmpty';
export interface ParamsFormErrors {
  timeLimit?: ParamsFormError;
  maxStops?: ParamsFormError;
  drivers?: ParamsFormError;
}

/** Whole positive number from an input ('' / decimals / junk → null). */
export function parseWholeNumber(value: string): number | null {
  const v = value.trim();
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

export function timeLimitOf(form: Pick<PlanParamsForm, 'timeLimit'>): number | null {
  const n = parseWholeNumber(form.timeLimit);
  return n !== null && n >= TIME_LIMIT_MIN && n <= TIME_LIMIT_MAX ? n : null;
}

/**
 * Validates the form. `driverIds` = explicit driver subset, or null for "all drivers on shift".
 */
export function validatePlanForm(form: PlanParamsForm, driverIds: readonly string[] | null): ParamsFormErrors {
  const errors: ParamsFormErrors = {};
  if (timeLimitOf(form) === null) errors.timeLimit = 'timeLimitRange';
  if (form.maxStops.trim() !== '') {
    const n = parseWholeNumber(form.maxStops);
    if (n === null || n < 1 || n > MAX_STOPS_LIMIT) errors.maxStops = 'maxStopsRange';
  }
  if (driverIds !== null && driverIds.length === 0) errors.drivers = 'driversEmpty';
  return errors;
}

export function hasErrors(errors: ParamsFormErrors): boolean {
  return Object.values(errors).some(Boolean);
}

export function toPlanParams(form: PlanParamsForm): PlanParams {
  const maxStops = form.maxStops.trim() === '' ? null : parseWholeNumber(form.maxStops);
  return {
    time_limit_s: timeLimitOf(form) ?? TIME_LIMIT_DEFAULT,
    balance_workload: form.balanceWorkload,
    max_stops_per_route: maxStops,
    use_territories: form.useTerritories,
    respect_restrictions: form.respectRestrictions,
    consolidate_same_address: form.consolidateSameAddress,
    solver: form.solver,
  };
}

/** POST /plans body. `driverIds` null = every driver on shift (driver_ids omitted). */
export function buildPlanCreate(input: {
  depotId: ID;
  date: LocalDate;
  waveId: ID | null;
  form: PlanParamsForm;
  driverIds: readonly ID[] | null;
}): PlanCreate {
  const body: PlanCreate = { depot_id: input.depotId, date: input.date, params: toPlanParams(input.form) };
  if (input.waveId) body.wave_id = input.waveId;
  if (input.driverIds !== null) body.driver_ids = [...input.driverIds];
  return body;
}

/** Form prefilled from an existing plan's params (re-planning keeps the dispatcher's choices). */
export function formFromParams(params: PlanParams | null | undefined): PlanParamsForm {
  const p = params ?? {};
  const solver = p.solver && SOLVERS.includes(p.solver) ? p.solver : DEFAULT_PARAMS_FORM.solver;
  return {
    timeLimit: typeof p.time_limit_s === 'number' ? String(p.time_limit_s) : DEFAULT_PARAMS_FORM.timeLimit,
    maxStops: typeof p.max_stops_per_route === 'number' ? String(p.max_stops_per_route) : '',
    balanceWorkload: p.balance_workload ?? DEFAULT_PARAMS_FORM.balanceWorkload,
    useTerritories: p.use_territories ?? DEFAULT_PARAMS_FORM.useTerritories,
    respectRestrictions: p.respect_restrictions ?? DEFAULT_PARAMS_FORM.respectRestrictions,
    consolidateSameAddress: p.consolidate_same_address ?? DEFAULT_PARAMS_FORM.consolidateSameAddress,
    solver,
  };
}

/** Server 422 field keys (`params.time_limit_s`, `driver_ids`) → form fields. */
export function serverFieldErrors(fieldErrors: Record<string, string>): Partial<Record<keyof ParamsFormErrors, string>> {
  const out: Partial<Record<keyof ParamsFormErrors, string>> = {};
  for (const [key, msg] of Object.entries(fieldErrors)) {
    if (key.endsWith('time_limit_s')) out.timeLimit = msg;
    else if (key.endsWith('max_stops_per_route')) out.maxStops = msg;
    else if (key.startsWith('driver_ids')) out.drivers = msg;
  }
  return out;
}
