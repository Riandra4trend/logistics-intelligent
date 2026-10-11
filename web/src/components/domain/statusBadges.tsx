// One badge per contract status enum: colour from src/lib/status.ts, label from enum.* i18n keys.
// Use these everywhere so a status looks identical on every page (and matches the map).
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
  RequestStatus,
  RiskSeverity,
  QcOrderStatus,
  ReoptStatus,
  ReplenishmentPlan,
  RiderStatus,
  RouteStatus,
  Shift,
  StopStatus,
  TransferSuggestion,
  VehicleLiveStatus,
} from '@/api/types';
import {
  ALERT_SEVERITY_COLORS,
  ALERT_STATUS_COLORS,
  FLEET_LOAN_STATUS_COLORS,
  JOB_STATUS_COLORS,
  PO_STATUS_COLORS,
  PREBUILD_STATUS_COLORS,
  REQUEST_STATUS_COLORS,
  RISK_SEVERITY_COLORS,
  NOTIFICATION_STATUS_COLORS,
  ORDER_STATUS_COLORS,
  PLAN_STATUS_COLORS,
  QC_ORDER_STATUS_COLORS,
  REOPT_STATUS_COLORS,
  REPLENISHMENT_STATUS_COLORS,
  RIDER_STATUS_COLORS,
  ROUTE_STATUS_COLORS,
  SCENARIO_STATUS_COLORS,
  SHIFT_STATUS_COLORS,
  STOP_STATUS_COLORS,
  TRANSFER_STATUS_COLORS,
  VEHICLE_STATUS_COLORS,
} from '@/lib/status';
import { StatusBadge } from '@/components/ui/Badge';
import { useI18n } from '@/i18n/I18nProvider';

function makeBadge<S extends string>(colors: Record<S, string>, group: string) {
  return function EnumBadge({ status, label, className }: { status: S; label?: string; className?: string }) {
    const { tOr } = useI18n();
    return <StatusBadge color={colors[status] ?? '#94a3b8'} label={label ?? tOr(`enum.${group}.${status}`, status)} className={className} />;
  };
}

export const VehicleStatusBadge = makeBadge<VehicleLiveStatus>(VEHICLE_STATUS_COLORS, 'vehicleStatus');
export const StopStatusBadge = makeBadge<StopStatus>(STOP_STATUS_COLORS, 'stopStatus');
/** Pass `label={tracking.status_label}` when the server already localized it. */
export const OrderStatusBadge = makeBadge<OrderStatus>(ORDER_STATUS_COLORS, 'orderStatus');
export const RouteStatusBadge = makeBadge<RouteStatus>(ROUTE_STATUS_COLORS, 'routeStatus');
export const PlanStatusBadge = makeBadge<PlanStatus>(PLAN_STATUS_COLORS, 'planStatus');
export const ReoptStatusBadge = makeBadge<ReoptStatus>(REOPT_STATUS_COLORS, 'reoptStatus');
export const AlertSeverityBadge = makeBadge<Alert['severity']>(ALERT_SEVERITY_COLORS, 'alertSeverity');
export const AlertStatusBadge = makeBadge<Alert['status']>(ALERT_STATUS_COLORS, 'alertStatus');
export const JobStatusBadge = makeBadge<Job['status']>(JOB_STATUS_COLORS, 'jobStatus');
export const ShiftStatusBadge = makeBadge<Shift['status']>(SHIFT_STATUS_COLORS, 'shiftStatus');
export const QcOrderStatusBadge = makeBadge<QcOrderStatus>(QC_ORDER_STATUS_COLORS, 'qcOrderStatus');
export const RiderStatusBadge = makeBadge<RiderStatus['status']>(RIDER_STATUS_COLORS, 'riderStatus');
export const TransferStatusBadge = makeBadge<TransferSuggestion['status']>(TRANSFER_STATUS_COLORS, 'transferStatus');
export const FleetLoanStatusBadge = makeBadge<FleetLoan['status']>(FLEET_LOAN_STATUS_COLORS, 'fleetLoanStatus');
export const ReplenishmentStatusBadge = makeBadge<ReplenishmentPlan['status']>(REPLENISHMENT_STATUS_COLORS, 'replenishmentStatus');
export const ScenarioStatusBadge = makeBadge<NetworkScenario['status']>(SCENARIO_STATUS_COLORS, 'scenarioStatus');
export const NotificationStatusBadge = makeBadge<Notification['status']>(NOTIFICATION_STATUS_COLORS, 'notificationStatus');
export const RiskSeverityBadge = makeBadge<RiskSeverity>(RISK_SEVERITY_COLORS, 'riskSeverity');
export const RequestStatusBadge = makeBadge<RequestStatus>(REQUEST_STATUS_COLORS, 'requestStatus');
export const PoStatusBadge = makeBadge<PoStatus>(PO_STATUS_COLORS, 'poStatus');
export const PrebuildStatusBadge = makeBadge<PrebuildStatus>(PREBUILD_STATUS_COLORS, 'prebuildStatus');
