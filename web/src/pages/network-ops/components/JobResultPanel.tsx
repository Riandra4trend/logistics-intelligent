import { useMemo, type ReactNode } from 'react';
import { useJob } from '@/api/hooks/jobs';
import { JobProgress } from '@/components/JobProgress';
import { Notice } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';

/**
 * Optimisation job kept in the URL: progress while it runs (GET /jobs/{id} every 2 s), then the
 * parsed result. A reload resumes polling or shows the finished result again.
 */
export function JobResultPanel<T>({
  jobId,
  parse,
  children,
}: {
  jobId: string;
  parse: (result: unknown) => T | null;
  children: (result: T) => ReactNode;
}) {
  const { t } = useI18n();
  const job = useJob(jobId);
  const completed = job.data?.status === 'completed';
  const parsed = useMemo(() => (completed ? parse(job.data?.result) : null), [completed, job.data, parse]);

  if (job.isError && !job.data) {
    return <ErrorState error={job.error} onRetry={() => void job.refetch()} compact />;
  }
  return (
    <div className="flex flex-col gap-3">
      <JobProgress jobId={jobId} />
      {completed && (parsed ? children(parsed) : <Notice tone="warning">{t('netops.common.unreadableResult')}</Notice>)}
    </div>
  );
}
