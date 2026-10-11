// Single source of truth for status colours. Used by map layers, tables, badges and legends,
// so a status always has exactly the same colour everywhere in the app.
import type {
  Alert,
  FleetLoan,
  Job,
  NetworkScenario,
  Notification,
  OrderStatus,
  PlanStatus,
  PoStatus,
  PrebuildStatus,
  QcOrderStatus,
  ReoptStatus,
  ReplenishmentPlan,
  RequestStatus,
  RiderStatus,
  RiskSeverity,
  RouteStatus,
  Shift,
  StopStatus,
  TransferSuggestion,
  VehicleLiveStatus,
} from '@/api/types';

export const VEHICLE_STATUS_COLORS: Record<VehicleLiveStatus, string> = {
  idle: '#f59e0b',
  en_route: '#2563eb',
  at_stop: '#7c3aed',
  on_break: '#0891b2',
  offline: '#6b7280',
  off_duty: '#9ca3af',
};

export const STOP_STATUS_COLORS: Record<StopStatus, string> = {
  pending: '#94a3b8',
  en_route: '#2563eb',
  arrived: '#7c3aed',
  completed: '#16a34a',
  failed: '#dc2626',
  cancelled: '#6b7280',
  skipped: '#6b7280',
};

export type RiskLevel = 'low' | 'medium' | 'high';

export const RISK_COLORS: Record<RiskLevel, string> = {
  low: '#16a34a',
  medium: '#f59e0b',
  high: '#dc2626',
};

/** < 0.3 low · 0.3–0.6 medium · ≥ 0.6 high. null/undefined/NaN → null (no risk score). */
export function riskLevel(risk: number | null | undefined): RiskLevel | null {
  if (risk === null || risk === undefined || Number.isNaN(risk)) return null;
  if (risk >= 0.6) return 'high';
  if (risk >= 0.3) return 'medium';
  return 'low';
}

export const NO_RISK_COLOR = '#cbd5e1';

export function riskColor(risk: number | null | undefined): string {
  const level = riskLevel(risk);
  return level ? RISK_COLORS[level] : NO_RISK_COLOR;
}

export const ORDER_STATUS_COLORS: Record<OrderStatus, string> = {
  pending: '#94a3b8',
  needs_geocode: '#f59e0b',
  assigned: '#0ea5e9',
  out_for_delivery: '#2563eb',
  delivered: '#16a34a',
  failed: '#dc2626',
  cancelled: '#6b7280',
  returned: '#c2410c',
};

export const ROUTE_STATUS_COLORS: Record<RouteStatus, string> = {
  draft: '#94a3b8',
  published: '#0ea5e9',
  in_progress: '#2563eb',
  completed: '#16a34a',
  cancelled: '#6b7280',
};

export const PLAN_STATUS_COLORS: Record<PlanStatus, string> = {
  queued: '#94a3b8',
  running: '#2563eb',
  completed: '#0d9488',
  failed: '#dc2626',
  published: '#16a34a',
  discarded: '#6b7280',
};

export const REOPT_STATUS_COLORS: Record<ReoptStatus, string> = {
  pending_approval: '#f59e0b',
  auto_applied: '#0ea5e9',
  approved: '#16a34a',
  rejected: '#dc2626',
  expired: '#9ca3af',
  superseded: '#6b7280',
  failed: '#b91c1c',
  no_change: '#94a3b8',
};

export const ALERT_SEVERITY_COLORS: Record<Alert['severity'], string> = {
  info: '#0284c7',
  warning: '#f59e0b',
  critical: '#dc2626',
};

export const ALERT_STATUS_COLORS: Record<Alert['status'], string> = {
  open: '#dc2626',
  acknowledged: '#f59e0b',
  resolved: '#16a34a',
};

export const JOB_STATUS_COLORS: Record<Job['status'], string> = {
  queued: '#94a3b8',
  running: '#2563eb',
  completed: '#16a34a',
  failed: '#dc2626',
  cancelled: '#6b7280',
};

export const SHIFT_STATUS_COLORS: Record<Shift['status'], string> = {
  scheduled: '#94a3b8',
  on_duty: '#2563eb',
  on_break: '#0891b2',
  off_duty: '#9ca3af',
  cancelled: '#6b7280',
  unavailable: '#dc2626',
};

export const QC_ORDER_STATUS_COLORS: Record<QcOrderStatus, string> = {
  received: '#94a3b8',
  allocated: '#0ea5e9',
  picking: '#7c3aed',
  ready: '#0891b2',
  assigned: '#f59e0b',
  picked_up: '#2563eb',
  delivered: '#16a34a',
  cancelled: '#6b7280',
  rejected: '#dc2626',
};

export const RIDER_STATUS_COLORS: Record<RiderStatus['status'], string> = {
  idle: '#f59e0b',
  assigned: '#7c3aed',
  delivering: '#2563eb',
  returning: '#0891b2',
  offline: '#6b7280',
};

export const TRANSFER_STATUS_COLORS: Record<TransferSuggestion['status'], string> = {
  suggested: '#f59e0b',
  approved: '#16a34a',
  rejected: '#dc2626',
  done: '#6b7280',
};

export const FLEET_LOAN_STATUS_COLORS: Record<FleetLoan['status'], string> = {
  requested: '#f59e0b',
  approved: '#16a34a',
  rejected: '#dc2626',
  returned: '#6b7280',
};

export const REPLENISHMENT_STATUS_COLORS: Record<ReplenishmentPlan['status'], string> = {
  queued: '#94a3b8',
  running: '#2563eb',
  completed: '#0d9488',
  failed: '#dc2626',
  approved: '#16a34a',
};

export const SCENARIO_STATUS_COLORS: Record<NetworkScenario['status'], string> = {
  queued: '#94a3b8',
  running: '#2563eb',
  completed: '#16a34a',
  failed: '#dc2626',
};

export const NOTIFICATION_STATUS_COLORS: Record<Notification['status'], string> = {
  queued: '#94a3b8',
  sent: '#16a34a',
  failed: '#dc2626',
  skipped: '#6b7280',
};

export const RISK_SEVERITY_COLORS: Record<RiskSeverity, string> = {
  critical: '#dc2626',
  warning: '#f59e0b',
  ok: '#16a34a',
};

export const REQUEST_STATUS_COLORS: Record<RequestStatus, string> = {
  requested: '#94a3b8',
  pending_approval: '#f59e0b',
  approved: '#2563eb',
  dispatched: '#7c3aed',
  delivered: '#16a34a',
  rejected: '#dc2626',
  cancelled: '#6b7280',
  unfulfillable: '#b91c1c',
};

export const PO_STATUS_COLORS: Record<PoStatus, string> = {
  suggested: '#f59e0b',
  approved: '#2563eb',
  sent: '#7c3aed',
  partially_received: '#0d9488',
  received: '#16a34a',
  cancelled: '#6b7280',
};

export const PREBUILD_STATUS_COLORS: Record<PrebuildStatus, string> = {
  queued: '#94a3b8',
  running: '#2563eb',
  completed: '#0d9488',
  failed: '#dc2626',
  active: '#16a34a',
  archived: '#6b7280',
};

/** Inventory freshness badge colours (LG-FR-81). */
export const FRESHNESS_COLORS = { fresh: '#16a34a', stale: '#dc2626', unknown: '#94a3b8' } as const;

/** Utilisation (0..1) → colour: comfortable < 0.85, tight < 1, over capacity ≥ 1. */
export function utilizationColor(u: number | null | undefined): string {
  if (u === null || u === undefined || Number.isNaN(u)) return NO_RISK_COLOR;
  if (u >= 1) return '#dc2626';
  if (u >= 0.85) return '#f59e0b';
  return '#2563eb';
}

/** Neutral palette used when an entity has no API-provided colour (e.g. sites by index). */
export const CATEGORICAL_COLORS = [
  '#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#4f46e5', '#059669', '#dc2626',
  '#0d9488', '#9333ea', '#65a30d', '#c026d3', '#0284c7', '#b45309',
];

export function categoricalColor(index: number): string {
  return CATEGORICAL_COLORS[((index % CATEGORICAL_COLORS.length) + CATEGORICAL_COLORS.length) % CATEGORICAL_COLORS.length];
}

/** Hex colour → rgba() string with alpha (for tinted badge backgrounds). */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
