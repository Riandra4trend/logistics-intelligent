// Targets from the PRD goals table (docs/PRD.md). Tones on this page are only applied where the PRD
// defines a target; every other metric is shown neutrally.
import type { KpiTone } from '@/components/ui/metrics';

/** "SLA: On-time rate ≥95%". */
export const ON_TIME_TARGET = 0.95;

/** "ETA accuracy: Mean absolute error ≤10 min for ETAs issued 60 min ahead". */
export const ETA_MAE_TARGET_MIN = 10;

export function onTimeTone(rate: number | null | undefined): KpiTone {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return 'default';
  return rate >= ON_TIME_TARGET ? 'good' : 'bad';
}

export function etaMaeTone(maeMin: number | null | undefined): KpiTone {
  if (maeMin === null || maeMin === undefined || Number.isNaN(maeMin)) return 'default';
  return maeMin <= ETA_MAE_TARGET_MIN ? 'good' : 'bad';
}
