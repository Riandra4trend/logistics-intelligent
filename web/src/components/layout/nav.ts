// Sidebar navigation, grouped as Operasional / Data Master / Analitik / Jaringan.
// `area` decides visibility per role (src/auth/permissions.ts) and is reused by the route guards.
import type { LucideIcon } from 'lucide-react';
import {
  BellRingIcon,
  BoxesIcon,
  CalendarRangeIcon,
  Building2Icon,
  CalendarDaysIcon,
  CarIcon,
  ChartColumnIcon,
  ChartLineIcon,
  ClipboardListIcon,
  GaugeIcon,
  HeadsetIcon,
  HexagonIcon,
  LayersIcon,
  MapIcon,
  MessagesSquareIcon,
  NetworkIcon,
  PackageIcon,
  RadarIcon,
  RouteIcon,
  ScaleIcon,
  ShieldAlertIcon,
  ShieldBanIcon,
  ShoppingCartIcon,
  ArrowLeftRightIcon,
  TagIcon,
  TriangleAlertIcon,
  TruckIcon,
  UserCogIcon,
  UsersIcon,
  WarehouseIcon,
  ZapIcon,
} from 'lucide-react';
import type { Area } from '@/auth/permissions';
import type { TKey } from '@/i18n/core';

export interface NavItem {
  to: string;
  labelKey: TKey;
  icon: LucideIcon;
  area: Area;
  /** Exact match for the active state (e.g. /network vs /network/sites). */
  end?: boolean;
}

export interface NavGroup {
  key: TKey;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    key: 'nav.group.operations',
    items: [
      { to: '/control-tower', labelKey: 'nav.controlTower', icon: MapIcon, area: 'monitoring' },
      { to: '/planning', labelKey: 'nav.planning', icon: RouteIcon, area: 'planning' },
      { to: '/exceptions', labelKey: 'nav.exceptions', icon: TriangleAlertIcon, area: 'planning' },
      { to: '/orders', labelKey: 'nav.orders', icon: PackageIcon, area: 'orders' },
      { to: '/cs', labelKey: 'nav.cs', icon: HeadsetIcon, area: 'ordersNotify' },
      { to: '/ask', labelKey: 'nav.ask', icon: MessagesSquareIcon, area: 'askOps' },
    ],
  },
  {
    key: 'nav.group.master',
    items: [
      { to: '/master/depots', labelKey: 'nav.depots', icon: Building2Icon, area: 'masterData' },
      { to: '/master/vehicles', labelKey: 'nav.vehicles', icon: TruckIcon, area: 'masterData' },
      { to: '/master/drivers', labelKey: 'nav.drivers', icon: UsersIcon, area: 'masterData' },
      { to: '/master/shifts', labelKey: 'nav.shifts', icon: CalendarDaysIcon, area: 'masterData' },
      { to: '/master/service-types', labelKey: 'nav.serviceTypes', icon: TagIcon, area: 'serviceTypes' },
      { to: '/master/zones', labelKey: 'nav.zones', icon: ShieldBanIcon, area: 'masterData' },
      { to: '/master/users', labelKey: 'nav.users', icon: UserCogIcon, area: 'users' },
    ],
  },
  {
    key: 'nav.group.analytics',
    items: [{ to: '/analytics', labelKey: 'nav.analytics', icon: ChartColumnIcon, area: 'analytics' }],
  },
  {
    key: 'nav.group.network',
    items: [
      { to: '/network', labelKey: 'nav.networkDashboard', icon: GaugeIcon, area: 'network', end: true },
      { to: '/network/sites', labelKey: 'nav.sites', icon: WarehouseIcon, area: 'network' },
      { to: '/network/skus', labelKey: 'nav.skus', icon: BoxesIcon, area: 'network' },
      { to: '/network/inventory', labelKey: 'nav.inventory', icon: ClipboardListIcon, area: 'network' },
      { to: '/network/service-areas', labelKey: 'nav.serviceAreas', icon: HexagonIcon, area: 'network' },
      { to: '/network/replenishment', labelKey: 'nav.replenishment', icon: LayersIcon, area: 'network' },
      { to: '/network/forecasts', labelKey: 'nav.forecasts', icon: ChartLineIcon, area: 'network' },
      { to: '/network/planning', labelKey: 'nav.networkPlanning', icon: NetworkIcon, area: 'network' },
      { to: '/network/quick-commerce', labelKey: 'nav.quickCommerce', icon: ZapIcon, area: 'network' },
      { to: '/network/transfers', labelKey: 'nav.transfers', icon: ArrowLeftRightIcon, area: 'network' },
      { to: '/network/scenarios', labelKey: 'nav.scenarios', icon: ScaleIcon, area: 'network' },
      { to: '/network/coverage', labelKey: 'nav.coverage', icon: RadarIcon, area: 'network' },
      { to: '/network/fleet-loans', labelKey: 'nav.fleetLoans', icon: CarIcon, area: 'network' },
    ],
  },
  {
    // docs/PROCUREMENT_USE_CASES.md: stock-out prevention and procurement
    key: 'nav.group.procurement',
    items: [
      { to: '/network/stock-risk', labelKey: 'nav.stockRisk', icon: ShieldAlertIcon, area: 'network' },
      { to: '/network/requests', labelKey: 'nav.requests', icon: BellRingIcon, area: 'network' },
      { to: '/network/purchase-orders', labelKey: 'nav.purchaseOrders', icon: ShoppingCartIcon, area: 'network' },
      { to: '/network/seasonality', labelKey: 'nav.seasonality', icon: CalendarRangeIcon, area: 'network' },
    ],
  },
];
