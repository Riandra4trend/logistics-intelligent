// Public, unauthenticated endpoints: tracking link (LG-FR-43) and driver consent text.
import { useQuery } from '@tanstack/react-query';
import { api, enc, isApiRequestError } from '../client';
import { qk } from '../keys';
import type { PublicTracking } from '../types';
import type { DriverConsentText } from '../payloads';

/**
 * GET /public/track/{token} (no auth). Auto-refreshes every `refresh_after_s` from the response.
 * 404 not_found / 410 expired are terminal: no retries, no polling.
 */
export function usePublicTracking(token: string | undefined) {
  return useQuery({
    queryKey: qk.publicTracking(token ?? ''),
    queryFn: ({ signal }) => api.get<PublicTracking>(`/public/track/${enc(token!)}`, undefined, { signal, auth: false }),
    enabled: !!token,
    retry: (count, error) => !(isApiRequestError(error) && (error.status === 404 || error.status === 410)) && count < 3,
    refetchInterval: (query) => {
      const err = query.state.error;
      if (isApiRequestError(err) && (err.status === 404 || err.status === 410)) return false;
      const s = query.state.data?.refresh_after_s;
      if (query.state.data && (query.state.data.status === 'delivered' || query.state.data.status === 'cancelled')) return false;
      return Math.max(10, s ?? 60) * 1000;
    },
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
}

export function useDriverConsent(lang: 'id' | 'en', enabled = true) {
  return useQuery({
    queryKey: qk.consent(lang),
    queryFn: ({ signal }) => api.get<DriverConsentText>('/public/consent/driver', { lang }, { signal, auth: false }),
    enabled,
    staleTime: Infinity,
  });
}
