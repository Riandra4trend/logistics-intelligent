import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../client';
import type { Job } from '../types';
import { JOB_POLL_MS, jobRefetchInterval } from './jobs';

const job = (status: Job['status']): Job => ({
  id: 'j1', kind: 'what_if', status, progress: 0.5, message: null, result: null, error: null,
  created_at: '2026-10-05T01:00:00Z', started_at: null, finished_at: null,
});

describe('job polling policy', () => {
  it('polls while queued/running or not loaded, stops when finished', () => {
    expect(jobRefetchInterval(undefined, null)).toBe(JOB_POLL_MS);
    expect(jobRefetchInterval(job('queued'), null)).toBe(JOB_POLL_MS);
    expect(jobRefetchInterval(job('running'), null)).toBe(JOB_POLL_MS);
    expect(jobRefetchInterval(job('completed'), null)).toBe(false);
    expect(jobRefetchInterval(job('failed'), null)).toBe(false);
  });

  it('stops on 4xx (unknown job) but keeps polling through transient errors', () => {
    expect(jobRefetchInterval(undefined, new ApiRequestError(404, 'not_found', 'x'))).toBe(false);
    expect(jobRefetchInterval(undefined, new ApiRequestError(403, 'forbidden', 'x'))).toBe(false);
    expect(jobRefetchInterval(undefined, new ApiRequestError(503, 'dependency_unavailable', 'x'))).toBe(JOB_POLL_MS);
    expect(jobRefetchInterval(undefined, new ApiRequestError(0, 'network_error', 'x'))).toBe(JOB_POLL_MS);
  });
});
