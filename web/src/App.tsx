import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Outlet } from 'react-router-dom';
import { AuthProvider } from '@/auth/AuthProvider';
import { RequireArea, RequireAuth, RoleLanding } from '@/auth/guards';
import type { Area } from '@/auth/permissions';
import { DepotProvider } from '@/context/DepotContext';
import { WsProvider } from '@/api/WsProvider';
import { AppShell, PageLoader } from '@/components/layout/AppShell';
import LoginPage from '@/pages/LoginPage';
import { DriverInfoPage, NotFoundPage, RouteErrorPage } from '@/pages/SystemPages';

// Route-level code splitting: every page is its own chunk (maps/charts load only where used).
const ControlTowerPage = lazy(() => import('@/pages/control-tower/ControlTowerPage'));
const ExceptionsPage = lazy(() => import('@/pages/exceptions/ExceptionsPage'));
const PlanningPage = lazy(() => import('@/pages/planning/PlanningPage'));
const OrdersPage = lazy(() => import('@/pages/orders/OrdersPage'));
const OrderCreatePage = lazy(() => import('@/pages/orders/OrderCreatePage'));
const OrderImportPage = lazy(() => import('@/pages/orders/OrderImportPage'));
const OrderDetailPage = lazy(() => import('@/pages/orders/OrderDetailPage'));
const CsPage = lazy(() => import('@/pages/cs/CsPage'));
const TrackingPage = lazy(() => import('@/pages/track/TrackingPage'));
const AskOpsPage = lazy(() => import('@/pages/ask/AskOpsPage'));
const DepotsPage = lazy(() => import('@/pages/master/DepotsPage'));
const VehiclesPage = lazy(() => import('@/pages/master/VehiclesPage'));
const DriversPage = lazy(() => import('@/pages/master/DriversPage'));
const ShiftsPage = lazy(() => import('@/pages/master/ShiftsPage'));
const ServiceTypesPage = lazy(() => import('@/pages/master/ServiceTypesPage'));
const ZonesPage = lazy(() => import('@/pages/master/ZonesPage'));
const UsersPage = lazy(() => import('@/pages/master/UsersPage'));
const AnalyticsPage = lazy(() => import('@/pages/analytics/AnalyticsPage'));
const ReplayPage = lazy(() => import('@/pages/analytics/ReplayPage'));
const NetworkDashboardPage = lazy(() => import('@/pages/network/NetworkDashboardPage'));
const SitesPage = lazy(() => import('@/pages/network/SitesPage'));
const SkusPage = lazy(() => import('@/pages/network/SkusPage'));
const InventoryPage = lazy(() => import('@/pages/network/InventoryPage'));
const ServiceAreasPage = lazy(() => import('@/pages/network/ServiceAreasPage'));
const ReplenishmentPage = lazy(() => import('@/pages/network/ReplenishmentPage'));
const ReplenishmentDetailPage = lazy(() => import('@/pages/network/ReplenishmentDetailPage'));
const ForecastsPage = lazy(() => import('@/pages/network/ForecastsPage'));
const NetworkPlanningPage = lazy(() => import('@/pages/network-ops/NetworkPlanningPage'));
const QuickCommercePage = lazy(() => import('@/pages/network-ops/QuickCommercePage'));
const TransfersPage = lazy(() => import('@/pages/network-ops/TransfersPage'));
const ScenariosPage = lazy(() => import('@/pages/network-ops/ScenariosPage'));
const CoveragePage = lazy(() => import('@/pages/network-ops/CoveragePage'));
const FleetLoansPage = lazy(() => import('@/pages/network-ops/FleetLoansPage'));
const StockRiskPage = lazy(() => import('@/pages/procurement/StockRiskPage'));
const RequestsPage = lazy(() => import('@/pages/procurement/RequestsPage'));
const PurchaseOrdersPage = lazy(() => import('@/pages/procurement/PurchaseOrdersPage'));
const SeasonalityPage = lazy(() => import('@/pages/procurement/SeasonalityPage'));

const guard = (area: Area, el: ReactNode) => <RequireArea area={area}>{el}</RequireArea>;

function RootLayout() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}

function StaffShell() {
  return (
    <RequireAuth>
      <DepotProvider>
        <WsProvider>
          <AppShell />
        </WsProvider>
      </DepotProvider>
    </RequireAuth>
  );
}

/** Route table (see README "Page map" for the LG-FR mapping). */
export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        path: '/track/:token',
        element: (
          <Suspense fallback={<PageLoader />}>
            <TrackingPage />
          </Suspense>
        ),
      },
      {
        path: '/driver',
        element: (
          <RequireAuth allowDriver>
            <DriverInfoPage />
          </RequireAuth>
        ),
      },
      {
        path: '/',
        element: <StaffShell />,
        children: [
          {
            // pathless layout: a crashing page renders the error inside the shell
            errorElement: <RouteErrorPage />,
            children: [
              { index: true, element: <RoleLanding /> },
              { path: 'control-tower', element: guard('monitoring', <ControlTowerPage />) },
              { path: 'planning', element: guard('planning', <PlanningPage />) },
              { path: 'exceptions', element: guard('planning', <ExceptionsPage />) },
              { path: 'orders', element: guard('orders', <OrdersPage />) },
              { path: 'orders/new', element: guard('orders', <OrderCreatePage />) },
              { path: 'orders/import', element: guard('orders', <OrderImportPage />) },
              { path: 'orders/:orderId', element: guard('orders', <OrderDetailPage />) },
              { path: 'cs', element: guard('ordersNotify', <CsPage />) },
              { path: 'ask', element: guard('askOps', <AskOpsPage />) },
              { path: 'master/depots', element: guard('masterData', <DepotsPage />) },
              { path: 'master/vehicles', element: guard('masterData', <VehiclesPage />) },
              { path: 'master/drivers', element: guard('masterData', <DriversPage />) },
              { path: 'master/shifts', element: guard('masterData', <ShiftsPage />) },
              { path: 'master/service-types', element: guard('serviceTypes', <ServiceTypesPage />) },
              { path: 'master/zones', element: guard('masterData', <ZonesPage />) },
              { path: 'master/users', element: guard('users', <UsersPage />) },
              { path: 'analytics', element: guard('analytics', <AnalyticsPage />) },
              { path: 'analytics/replay/:routeId', element: guard('analytics', <ReplayPage />) },
              { path: 'network', element: guard('network', <NetworkDashboardPage />) },
              { path: 'network/sites', element: guard('network', <SitesPage />) },
              { path: 'network/skus', element: guard('network', <SkusPage />) },
              { path: 'network/inventory', element: guard('network', <InventoryPage />) },
              { path: 'network/service-areas', element: guard('network', <ServiceAreasPage />) },
              { path: 'network/replenishment', element: guard('network', <ReplenishmentPage />) },
              { path: 'network/replenishment/:planId', element: guard('network', <ReplenishmentDetailPage />) },
              { path: 'network/forecasts', element: guard('network', <ForecastsPage />) },
              { path: 'network/planning', element: guard('network', <NetworkPlanningPage />) },
              { path: 'network/quick-commerce', element: guard('network', <QuickCommercePage />) },
              { path: 'network/transfers', element: guard('network', <TransfersPage />) },
              { path: 'network/scenarios', element: guard('network', <ScenariosPage />) },
              { path: 'network/coverage', element: guard('network', <CoveragePage />) },
              { path: 'network/fleet-loans', element: guard('network', <FleetLoansPage />) },
              { path: 'network/stock-risk', element: guard('network', <StockRiskPage />) },
              { path: 'network/requests', element: guard('network', <RequestsPage />) },
              { path: 'network/purchase-orders', element: guard('network', <PurchaseOrdersPage />) },
              { path: 'network/seasonality', element: guard('network', <SeasonalityPage />) },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
