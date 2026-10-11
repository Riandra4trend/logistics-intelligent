import { useEffect, useRef } from 'react';
import { CircleCheckIcon, CircleXIcon, LoaderCircleIcon } from 'lucide-react';
import { useJob } from '@/api/hooks/jobs';
import type { Job } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { ProgressBar } from '@/components/ui/metrics';
import { EMPTY, formatPercent } from '@/lib/format';

/**
 * Polls GET /jobs/{id} every 2 s and shows status + progress. Calls `onDone` once when the job
 * completes (with its result) and `onFailed` when it fails/cancels.
 */
export function JobProgress<TResult = unknown>({
  jobId,
  onDone,
  onFailed,
  compact,
}: {
  jobId: string | null | undefined;
  onDone?: (result: TResult | null, job: Job) => void;
  onFailed?: (job: Job) => void;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: job, error } = useJob<TResult>(jobId);
  const notified = useRef<string | null>(null);

  useEffect(() => {
    if (!job || notified.current === job.id) return;
    if (job.status === 'completed') {
      notified.current = job.id;
      onDone?.(job.result as TResult | null, job);
    } else if (job.status === 'failed' || job.status === 'cancelled') {
      notified.current = job.id;
      onFailed?.(job);
    }
  }, [job, onDone, onFailed]);

  if (!jobId) return null;
  if (error && !job) return <p className="text-xs text-red-700">{t('common.errorTitle')}</p>;
  if (!job) {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-500">
        <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden /> {t('common.jobQueued')}
      </p>
    );
  }
  const running = job.status === 'queued' || job.status === 'running';
  return (
    <div className="flex flex-col gap-1.5" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-xs">
        {running && <LoaderCircleIcon className="size-3.5 animate-spin text-blue-700" aria-hidden />}
        {job.status === 'completed' && <CircleCheckIcon className="size-3.5 text-green-600" aria-hidden />}
        {(job.status === 'failed' || job.status === 'cancelled') && <CircleXIcon className="size-3.5 text-red-600" aria-hidden />}
        <span className="font-medium text-slate-800">
          {job.status === 'running'
            ? t('common.jobRunning', { pct: formatPercent(job.progress, locale) })
            : job.status === 'failed'
              ? t('common.jobFailed', { error: job.error ?? EMPTY })
              : job.status === 'completed'
                ? t('common.jobCompleted')
                : t(`enum.jobStatus.${job.status}`)}
        </span>
        {job.message && !compact && <span className="truncate text-slate-500">· {job.message}</span>}
      </div>
      {running && <ProgressBar value={job.progress} label={formatPercent(job.progress, locale)} />}
    </div>
  );
}
