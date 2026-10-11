// Master data: vehicles, drivers, shifts, service types (SLA matrix), restriction zones.
import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { Driver, ReoptEvent, RestrictionZone, ServiceType, Shift, Vehicle } from '../types';
import type {
  BreakdownRequest,
  DriverCreate,
  DriverListQuery,
  DriverUpdate,
  RestrictionZoneCreate,
  RestrictionZoneUpdate,
  ServiceTypeCreate,
  ServiceTypeHistoryEntry,
  ServiceTypeUpdate,
  ShiftBulkCreate,
  ShiftBulkResult,
  ShiftCreate,
  ShiftListQuery,
  ShiftUpdate,
  UnavailableRequest,
  VehicleCreate,
  VehicleListQuery,
  VehicleUpdate,
} from '../payloads';

// ---- vehicles -----------------------------------------------------------------------------------

export function useVehicles(q: VehicleListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.vehicles.list(q),
    queryFn: ({ signal }) => api.get<Vehicle[]>('/vehicles', { ...q }, { signal }),
    enabled,
  });
}

export function useVehicle(id: string | undefined) {
  return useQuery({
    queryKey: qk.vehicles.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Vehicle>(`/vehicles/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

export function useCreateVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: VehicleCreate) => api.post<Vehicle>('/vehicles', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.vehicles.all }),
  });
}

export function useUpdateVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: VehicleUpdate }) => api.patch<Vehicle>(`/vehicles/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.vehicles.all }),
  });
}

export function useDeleteVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/vehicles/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.vehicles.all }),
  });
}

/** POST /vehicles/{id}/breakdown → ReoptEvent (always pending_approval, LG-FR-32). */
export function useReportBreakdown() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: BreakdownRequest }) =>
      api.post<ReoptEvent>(`/vehicles/${enc(id)}/breakdown`, body),
    onSuccess: (ev) => {
      qc.setQueryData(qk.reopt.detail(ev.id), ev);
      void qc.invalidateQueries({ queryKey: qk.reopt.all });
      void qc.invalidateQueries({ queryKey: qk.vehicles.all });
      void qc.invalidateQueries({ queryKey: qk.monitor.all });
      void qc.invalidateQueries({ queryKey: qk.routes.all });
    },
  });
}

// ---- drivers ------------------------------------------------------------------------------------

export function useDrivers(q: DriverListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.drivers.list(q),
    queryFn: ({ signal }) => api.get<Driver[]>('/drivers', { ...q }, { signal }),
    enabled,
  });
}

export function useDriver(id: string | undefined) {
  return useQuery({
    queryKey: qk.drivers.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Driver>(`/drivers/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

export function useCreateDriver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DriverCreate) => api.post<Driver>('/drivers', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.drivers.all });
      void qc.invalidateQueries({ queryKey: qk.users.all });
    },
  });
}

export function useUpdateDriver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DriverUpdate }) => api.patch<Driver>(`/drivers/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.drivers.all }),
  });
}

export function useDeleteDriver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/drivers/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.drivers.all }),
  });
}

/** POST /drivers/{id}/unavailable → ReoptEvent (LG-FR-32). */
export function useMarkDriverUnavailable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UnavailableRequest }) =>
      api.post<ReoptEvent>(`/drivers/${enc(id)}/unavailable`, body),
    onSuccess: (ev) => {
      qc.setQueryData(qk.reopt.detail(ev.id), ev);
      void qc.invalidateQueries({ queryKey: qk.reopt.all });
      void qc.invalidateQueries({ queryKey: qk.shifts.all });
    },
  });
}

// ---- shifts -------------------------------------------------------------------------------------

export function useShifts(q: ShiftListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.shifts.list(q),
    queryFn: ({ signal }) => api.get<Shift[]>('/shifts', { ...q }, { signal }),
    enabled,
  });
}

export function useCreateShift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ShiftCreate) => api.post<Shift>('/shifts', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.shifts.all }),
  });
}

export function useBulkCreateShifts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ShiftBulkCreate) => api.post<ShiftBulkResult>('/shifts/bulk', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.shifts.all }),
  });
}

export function useUpdateShift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ShiftUpdate }) => api.patch<Shift>(`/shifts/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.shifts.all }),
  });
}

export function useDeleteShift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/shifts/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.shifts.all }),
  });
}

// ---- service types (SLA matrix) -------------------------------------------------------------------

export function useServiceTypes(enabled = true) {
  return useQuery({
    queryKey: qk.serviceTypes.list(),
    queryFn: ({ signal }) => api.get<ServiceType[]>('/service-types', undefined, { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** code → ServiceType lookup (name is localized by the server, colour for chips). */
export function useServiceTypeLookup(): (code: string | null | undefined) => ServiceType | undefined {
  const { data } = useServiceTypes();
  return useMemo(() => {
    const map = new Map((data ?? []).map((s) => [s.code, s]));
    return (code) => (code ? map.get(code) : undefined);
  }, [data]);
}

export function useServiceTypeHistory(code: string | undefined) {
  return useQuery({
    queryKey: qk.serviceTypes.history(code ?? ''),
    queryFn: ({ signal }) =>
      api.get<ServiceTypeHistoryEntry[]>(`/service-types/${enc(code!)}/history`, undefined, { signal }),
    enabled: !!code,
  });
}

export function useCreateServiceType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ServiceTypeCreate) => api.post<ServiceType>('/service-types', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.serviceTypes.all }),
  });
}

export function useUpdateServiceType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, body }: { code: string; body: ServiceTypeUpdate }) =>
      api.patch<ServiceType>(`/service-types/${enc(code)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.serviceTypes.all }),
  });
}

/** DELETE /service-types/{code} deactivates. */
export function useDeactivateServiceType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.delete(`/service-types/${enc(code)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.serviceTypes.all }),
  });
}

// ---- restriction zones --------------------------------------------------------------------------

export function useRestrictionZones(enabled = true) {
  return useQuery({
    queryKey: qk.zones.list(),
    queryFn: ({ signal }) => api.get<RestrictionZone[]>('/restriction-zones', undefined, { signal }),
    enabled,
  });
}

export function useCreateRestrictionZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RestrictionZoneCreate) => api.post<RestrictionZone>('/restriction-zones', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.zones.all }),
  });
}

export function useUpdateRestrictionZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RestrictionZoneUpdate }) =>
      api.patch<RestrictionZone>(`/restriction-zones/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.zones.all }),
  });
}

export function useDeleteRestrictionZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/restriction-zones/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.zones.all }),
  });
}
