// Role → capability matrix, transcribed from the roles table in docs/API.md §0.
import type { Role } from '@/api/types';

export type Area =
  | 'users'
  | 'masterData' // depots, vehicles, drivers, shifts, zones (read); vehicles, drivers, zones (write)
  | 'depotEdit' // PATCH /depots/{id}
  | 'depotLifecycle' // POST /depots, DELETE /depots/{id} (create / deactivate)
  | 'shifts' // POST/PATCH/DELETE /shifts, POST /shifts/bulk
  | 'serviceTypes'
  | 'orders'
  | 'ordersNotify' // cs: "R + notify/lookup"
  | 'planning' // planning, routes, re-opt approvals
  | 'monitoring' // monitoring, alerts
  | 'analytics' // aggregate
  | 'analyticsNamed' // per named driver (dispatcher sees anonymized)
  | 'whatIf' // POST /analytics/what-if
  | 'etaTrain' // POST /eta/train
  | 'askOps'
  | 'network'
  | 'networkQcOps' // dispatcher: "R + QC operations"
  | 'fleetLoanRequest' // POST /network/fleet-loans and /return
  | 'fleetLoanDecide' // /approve and /reject
  | 'driverApp';

export type Access = 'none' | 'read' | 'write';

const MATRIX: Record<Area, Partial<Record<Role, Access>>> = {
  users: { admin: 'write', ops_manager: 'read' },
  masterData: { admin: 'write', ops_manager: 'read', dispatcher: 'read', fleet_admin: 'write' },
  depotEdit: { admin: 'write', fleet_admin: 'write' },
  depotLifecycle: { admin: 'write' },
  shifts: { admin: 'write', ops_manager: 'read', dispatcher: 'write', fleet_admin: 'write' },
  serviceTypes: { admin: 'write', ops_manager: 'write', dispatcher: 'read', cs: 'read', fleet_admin: 'read' },
  orders: { admin: 'write', ops_manager: 'write', dispatcher: 'write', cs: 'read' },
  ordersNotify: { admin: 'write', ops_manager: 'write', dispatcher: 'write', cs: 'write' },
  planning: { admin: 'write', ops_manager: 'write', dispatcher: 'write' },
  monitoring: { admin: 'write', ops_manager: 'write', dispatcher: 'write', cs: 'read', fleet_admin: 'read' },
  analytics: { admin: 'read', ops_manager: 'read', dispatcher: 'read', fleet_admin: 'read' },
  analyticsNamed: { admin: 'read', ops_manager: 'read' },
  whatIf: { admin: 'write', ops_manager: 'write', dispatcher: 'write' },
  etaTrain: { admin: 'write', ops_manager: 'write' },
  askOps: { admin: 'write', ops_manager: 'write', dispatcher: 'write' },
  network: { admin: 'write', ops_manager: 'write', dispatcher: 'read', fleet_admin: 'read' },
  networkQcOps: { admin: 'write', ops_manager: 'write', dispatcher: 'write' },
  fleetLoanRequest: { admin: 'write', ops_manager: 'write', fleet_admin: 'write' },
  fleetLoanDecide: { admin: 'write', ops_manager: 'write' },
  driverApp: { driver: 'write' },
};

export function accessOf(role: Role | null | undefined, area: Area): Access {
  if (!role) return 'none';
  return MATRIX[area][role] ?? 'none';
}

export function canRead(role: Role | null | undefined, area: Area): boolean {
  return accessOf(role, area) !== 'none';
}

export function canWrite(role: Role | null | undefined, area: Area): boolean {
  return accessOf(role, area) === 'write';
}

/** Where a role lands after login (or when opening "/"). */
export function landingPath(role: Role | null | undefined): string {
  switch (role) {
    case 'driver':
      return '/driver';
    case 'cs':
      return '/cs';
    case 'fleet_admin':
      return '/master/vehicles';
    default:
      return '/control-tower';
  }
}

/**
 * Sanitises the `next` redirect target after login: only same-origin absolute paths.
 * Rejects protocol-relative ("//evil"), backslash tricks ("/\\evil"), schemes and the login page itself.
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next) return null;
  let decoded = next;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\')) return null;
  if (/^\/+[a-z][a-z0-9+.-]*:/i.test(decoded) || /[\u0000-\u001f]/.test(decoded)) return null;
  if (decoded === '/login' || decoded.startsWith('/login?') || decoded.startsWith('/login/')) return null;
  return decoded;
}
