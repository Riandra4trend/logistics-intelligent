// Network module — sites, SKUs, inventory, sales, promotions, calendar, service areas,
// coverage and dashboard (LG-FR-80..82, 112, 113).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { ID, InventoryLevel, Page, ServiceAreaCell, Site, Sku } from '../types';
import type {
  AppliedResponse,
  CalendarDay,
  CoverageQuery,
  CoverageResponse,
  InventoryFreshness,
  InventoryQuery,
  InventoryUpload,
  InventoryUploadResult,
  NetworkDashboard,
  NetworkDashboardQuery,
  Promotion,
  SalesUpload,
  SalesUploadResult,
  ServiceAreasAutoRequest,
  SiteCreate,
  SiteListQuery,
  SiteUpdate,
  SkuCreate,
  SkuListQuery,
  SkuUpdate,
} from '../payloads';

// ---- sites --------------------------------------------------------------------------------------

export function useSites(q: SiteListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.sites.list(q),
    queryFn: ({ signal }) => api.get<Site[]>('/network/sites', { ...q }, { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useSite(id: ID | undefined) {
  return useQuery({
    queryKey: qk.network.sites.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Site>(`/network/sites/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

export function useCreateSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SiteCreate) => api.post<Site>('/network/sites', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.sites.all }),
  });
}

export function useUpdateSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: SiteUpdate }) => api.patch<Site>(`/network/sites/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.sites.all }),
  });
}

export function useDeleteSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.delete(`/network/sites/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.sites.all }),
  });
}

// ---- SKUs ---------------------------------------------------------------------------------------

export function useSkus(q: SkuListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.skus.list(q),
    queryFn: ({ signal }) => api.get<Sku[]>('/network/skus', { ...q }, { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useCreateSku() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SkuCreate) => api.post<Sku>('/network/skus', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.skus.all }),
  });
}

export function useUpdateSku() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: SkuUpdate }) => api.patch<Sku>(`/network/skus/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.skus.all }),
  });
}

export function useDeleteSku() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.delete(`/network/skus/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.skus.all }),
  });
}

// ---- inventory ----------------------------------------------------------------------------------

export function useInventory(q: InventoryQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.inventory.list(q),
    queryFn: ({ signal }) => api.get<Page<InventoryLevel>>('/network/inventory', { ...q }, { signal }),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000, // dark-store stock is refreshed every ≤5 min upstream
  });
}

export function useInventoryFreshness(enabled = true) {
  return useQuery({
    queryKey: qk.network.inventory.freshness(),
    queryFn: ({ signal }) => api.get<InventoryFreshness[]>('/network/inventory/freshness', undefined, { signal }),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useUploadInventory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: InventoryUpload) => api.post<InventoryUploadResult>('/network/inventory', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.inventory.all }),
  });
}

export function useUploadSales() {
  return useMutation({
    mutationFn: (body: SalesUpload) => api.post<SalesUploadResult>('/network/sales', body),
  });
}

export function usePromotions(enabled = true) {
  return useQuery({
    queryKey: qk.network.promotions,
    queryFn: ({ signal }) => api.get<Promotion[]>('/network/promotions', undefined, { signal }),
    enabled,
  });
}

export function useCreatePromotion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<Promotion, 'id'>) => api.post<Promotion>('/network/promotions', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.promotions }),
  });
}

export function useCalendar(year: number, enabled = true) {
  return useQuery({
    queryKey: qk.network.calendar(year),
    queryFn: ({ signal }) => api.get<CalendarDay[]>('/network/calendar', { year }, { signal }),
    enabled,
  });
}

/** PUT /network/calendar?year= replaces the year's special days. */
export function useSaveCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ year, days }: { year: number; days: CalendarDay[] }) =>
      api.put<CalendarDay[]>(`/network/calendar?year=${year}`, days),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: qk.network.calendar(v.year) }),
  });
}

// ---- service areas (H3) -------------------------------------------------------------------------

export function useServiceAreas(siteId?: ID, enabled = true) {
  return useQuery({
    queryKey: qk.network.serviceAreas(siteId),
    queryFn: ({ signal }) => api.get<ServiceAreaCell[]>('/network/service-areas', { site_id: siteId }, { signal }),
    enabled,
  });
}

export function useSaveServiceAreas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cells: ServiceAreaCell[]) => api.put<{ updated: number }>('/network/service-areas', { cells }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.serviceAreasAll }),
  });
}

export function useDeleteServiceAreaCell() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (h3: string) => api.delete(`/network/service-areas/${enc(h3)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.serviceAreasAll }),
  });
}

export function useAutoServiceAreas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ServiceAreasAutoRequest) => api.post<{ cells: number }>('/network/service-areas/auto', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.serviceAreasAll }),
  });
}

// ---- coverage & dashboard -----------------------------------------------------------------------

export function useCoverage(q: CoverageQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.coverage(q),
    queryFn: ({ signal }) =>
      api.get<CoverageResponse>('/network/coverage', { site_ids: q.site_ids, minutes: q.minutes }, { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useNetworkDashboard(q: NetworkDashboardQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.dashboard(q),
    queryFn: ({ signal }) => api.get<NetworkDashboard>('/network/dashboard', { ...q }, { signal }),
    enabled,
  });
}

export type { AppliedResponse };
