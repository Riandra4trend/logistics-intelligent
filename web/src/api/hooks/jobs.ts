import { useQuery } from '@tanstack/react-query';
import { api, enc, isApiRequestError } from '../client';
import { qk } from '../keys';
import type { Job } from '../types';

export const JOB_POLL_MS = 2000;

export function isJobActive(job: Pick<Job, 'status'> | null | undefined): boolean {
  return !!job && (job.status === 'queued' || job.status === 'running');
}

/**
 * Poll policy: every 2 s while the job is queued/running or not loaded yet; stop once it is finished,
 * and stop on a 4xx (unknown / forbidden job id: retrying cannot help). 5xx / network errors keep polling.
 */
export function jobRefetchInterval(job: Job | undefined, error: unknown): number | false {
  if (isApiRequestError(error) && error.status >= 400 && error.status < 500) return false;
  if (!job) return JOB_POLL_MS;
  return isJobActive(job) ? JOB_POLL_MS : false;
}

/** GET /jobs/{id}, polled every 2 s while queued/running. */
export function useJob<TResult = unknown>(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.jobs.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Job>(`/jobs/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
    refetchInterval: (query) => jobRefetchInterval(query.state.data, query.state.error),
    staleTime: 0,
    select: (job) => job as Job & { result: TResult | null },
  });
}
