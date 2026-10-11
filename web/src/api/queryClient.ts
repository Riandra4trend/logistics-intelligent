import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ERROR_CODES, errorMessage, isApiRequestError } from './client';
import { qk } from './keys';
import { toast } from '@/components/ui/toast';
import { translate } from '@/i18n/core';

/** Per-mutation options read by the global MutationCache handlers. */
export interface AppMutationMeta extends Record<string, unknown> {
  /** Success toast (string, or a function evaluated at success time so it uses the current language). */
  successMessage?: string | (() => string);
  /** false → no generic error toast (the component renders the error inline). Conflict codes are always handled. */
  errorToast?: boolean;
}

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: AppMutationMeta;
  }
}

/**
 * Global mutation error policy:
 *  - 409 version_conflict → refetch everything on screen + explain that data changed
 *  - 409 stale_proposal   → refetch proposals + routes + explain
 *  - 409 stop_frozen      → refetch routes/plans (reverts optimistic drags) + explain the freeze rule
 *  - 401 after failed refresh → silent (the client is already redirecting to /login)
 *  - anything else → toast with the server's localized error.message
 */
export function handleMutationError(qc: QueryClient, error: unknown, meta?: AppMutationMeta): void {
  if (isApiRequestError(error)) {
    switch (error.code) {
      case ERROR_CODES.versionConflict:
        toast.warning(translate('errors.versionConflict'), { description: error.message });
        void qc.invalidateQueries();
        return;
      case ERROR_CODES.staleProposal:
        toast.warning(translate('errors.staleProposal'), { description: error.message });
        void qc.invalidateQueries({ queryKey: qk.reopt.all });
        void qc.invalidateQueries({ queryKey: qk.routes.all });
        void qc.invalidateQueries({ queryKey: qk.plans.all });
        return;
      case ERROR_CODES.stopFrozen:
        toast.warning(translate('errors.stopFrozen'), { description: error.message });
        void qc.invalidateQueries({ queryKey: qk.routes.all });
        void qc.invalidateQueries({ queryKey: qk.plans.all });
        return;
      case ERROR_CODES.unauthorized:
        return;
      default:
        break;
    }
  }
  if (meta?.errorToast === false) return;
  const fieldErrors = isApiRequestError(error) ? error.fieldErrors : {};
  const firstField = Object.entries(fieldErrors)[0];
  toast.error(errorMessage(error), {
    description: firstField ? `${firstField[0]}: ${firstField[1]}` : undefined,
  });
}

export function createAppQueryClient(): QueryClient {
  const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache(),
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => handleMutationError(qc, error, mutation.meta),
      onSuccess: (_data, _variables, _onMutateResult, mutation) => {
        const msg = mutation.meta?.successMessage;
        if (msg) toast.success(typeof msg === 'function' ? msg() : msg);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          if (isApiRequestError(error)) {
            if (error.status === 0 || error.status >= 500) return failureCount < 2;
            if (error.status === 408 || error.status === 429) return failureCount < 2;
            return false; // 4xx are not transient
          }
          return failureCount < 1;
        },
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      },
      mutations: {
        retry: false,
      },
    },
  });
  return qc;
}
