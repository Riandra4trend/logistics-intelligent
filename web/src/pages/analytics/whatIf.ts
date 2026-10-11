// What-if scenario form logic (pure, unit-tested in whatIf.test.ts). Limits mirror the server schema
// (WhatIfScenario: add_drivers 0..200, cutoff_shift_min −720..720, date not in the future).
import type { LatLng, LocalDate, PlanMetrics, VehicleType, WhatIfResult, WhatIfScenario } from '@/api/types';
import { isValidLatLng } from '@/lib/geo';
import { isValidLocalDate } from './range';

export const MAX_ADD_DRIVERS = 200;
export const MAX_CUTOFF_SHIFT_MIN = 720;

export const VEHICLE_TYPES: readonly VehicleType[] = ['motorbike', 'car', 'van', 'cde', 'cdd', 'wingbox'];

export interface WhatIfFormState {
  date: string;
  addDrivers: string;
  vehicleType: VehicleType | '';
  cutoffShift: string;
  moveDepotTo: LatLng | null;
  addDepotAt: LatLng | null;
}

export type WhatIfError = 'dateInvalid' | 'dateFuture' | 'driversInvalid' | 'cutoffInvalid' | 'pinInvalid' | 'empty';

export interface WhatIfValidation {
  scenario: WhatIfScenario | null;
  errors: Partial<Record<'date' | 'addDrivers' | 'cutoffShift' | 'pins' | 'form', WhatIfError>>;
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
const roundLatLng = (p: LatLng): LatLng => ({ lat: round6(p.lat), lng: round6(p.lng) });

/** Same rules as parseNumberInput (ui/form): '' → null, comma decimal accepted. */
function parseNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function intInRange(text: string, min: number, max: number): number | null | 'invalid' {
  if (text.trim() === '') return null;
  const n = parseNumber(text);
  if (n === null || !Number.isInteger(n) || n < min || n > max) return 'invalid';
  return n;
}

/** Validates the form and builds the request scenario (only the fields that change something). */
export function buildScenario(form: WhatIfFormState, today: LocalDate): WhatIfValidation {
  const errors: WhatIfValidation['errors'] = {};
  if (!isValidLocalDate(form.date)) errors.date = 'dateInvalid';
  else if (form.date > today) errors.date = 'dateFuture';

  const drivers = intInRange(form.addDrivers, 0, MAX_ADD_DRIVERS);
  if (drivers === 'invalid') errors.addDrivers = 'driversInvalid';
  const shift = intInRange(form.cutoffShift, -MAX_CUTOFF_SHIFT_MIN, MAX_CUTOFF_SHIFT_MIN);
  if (shift === 'invalid') errors.cutoffShift = 'cutoffInvalid';
  if ((form.moveDepotTo && !isValidLatLng(form.moveDepotTo)) || (form.addDepotAt && !isValidLatLng(form.addDepotAt))) {
    errors.pins = 'pinInvalid';
  }
  if (Object.keys(errors).length > 0) return { scenario: null, errors };

  const scenario: WhatIfScenario = {};
  if (typeof drivers === 'number' && drivers > 0) {
    scenario.add_drivers = drivers;
    // The vehicle type only applies to the added drivers.
    if (form.vehicleType) scenario.add_vehicle_type = form.vehicleType;
  }
  if (typeof shift === 'number' && shift !== 0) scenario.cutoff_shift_min = shift;
  if (form.moveDepotTo) scenario.move_depot_to = roundLatLng(form.moveDepotTo);
  if (form.addDepotAt) scenario.add_depot_at = roundLatLng(form.addDepotAt);
  if (Object.keys(scenario).length === 0) return { scenario: null, errors: { form: 'empty' } };
  return { scenario, errors: {} };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isPlanMetrics(v: unknown): v is PlanMetrics {
  return isRecord(v) && typeof v.total_distance_m === 'number' && typeof v.total_cost === 'number' && typeof v.vehicles_used === 'number';
}

/** Job.result is untyped in the contract: only render it when it really is a WhatIfResult. */
export function isWhatIfResult(v: unknown): v is WhatIfResult {
  return (
    isRecord(v) &&
    typeof v.date === 'string' &&
    isPlanMetrics(v.baseline) &&
    isPlanMetrics(v.result) &&
    isRecord(v.delta) &&
    (v.notes === undefined || Array.isArray(v.notes))
  );
}
