import { useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon } from 'lucide-react';
import { useWeeklyReport } from '@/api/hooks/analytics';
import type { WeeklyReport } from '@/api/types';
import { SourceBadge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input } from '@/components/ui/form';
import { Card, Toolbar } from '@/components/ui/layout';
import { CopyButton, Notice } from '@/components/ui/misc';
import { EmptyState, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { addDays, startOfWeek } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { DeltaText, delta } from './compare';
import { isValidLocalDate } from './range';
import { useMetricFormat } from './useMetricFormat';
import { REPORT_METRICS, reportClipboardText, toParagraphs, type ReportMetric } from './weekly';

/** First Monday the week picker offers (also the `step` base so only Mondays are valid in the native picker). */
const MIN_WEEK = '2020-01-06';

/**
 * Generated reports for this browser session (depot|week|language): switching tabs must not throw away a
 * report, and regenerating spends Gemini quota. Reports are depot aggregates (no per-driver data).
 */
const reportCache = new Map<string, WeeklyReport>();
const cacheKey = (depotId: string, week: string, locale: string) => `${depotId}|${week}|${locale}`;

function ReportView({ report }: { report: WeeklyReport }) {
  const { t } = useI18n();
  const f = useFormat();
  const mf = useMetricFormat();
  const weekLabel = t('an.weekly.weekRange', { from: f.date(report.week_start), to: f.date(addDays(report.week_start, 6)) });
  const paragraphs = toParagraphs(report.narrative);
  const prev = report.previous;

  const columns: Column<ReportMetric>[] = [
    { key: 'metric', header: t('an.weekly.metric'), cell: (m) => t(`an.weekly.metric.${m.key}`) },
    {
      key: 'previous',
      header: t('an.weekly.previousWeek'),
      align: 'right',
      cell: (m) => <span className="text-slate-600">{prev ? mf.value(m.kind, m.get(prev)) : mf.value(m.kind, null)}</span>,
    },
    { key: 'current', header: t('an.weekly.thisWeek'), align: 'right', cell: (m) => <span className="font-medium text-slate-900">{mf.value(m.kind, m.get(report.metrics))}</span> },
    {
      key: 'delta',
      header: t('common.change'),
      align: 'right',
      cell: (m) => <DeltaText value={prev ? delta(m.get(prev), m.get(report.metrics)) : null} better={m.better} formatAbs={mf.deltaAbs(m.kind)} />,
    },
  ];

  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card
        title={weekLabel}
        subtitle={t('an.weekly.generatedAt', { time: f.dateTime(report.generated_at) })}
        actions={
          <>
            <SourceBadge source={report.source} label={t(`enum.explanationSource.${report.source}`)} />
            <CopyButton text={reportClipboardText(report.narrative, report.highlights, weekLabel)} label={t('an.weekly.copy')} />
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {paragraphs.length === 0 ? (
            <p className="text-sm text-slate-500">{t('an.weekly.noNarrative')}</p>
          ) : (
            <div className="flex max-w-prose flex-col gap-2 text-sm leading-6 text-slate-800">
              {paragraphs.map((p, i) => (
                <p key={i} className="whitespace-pre-line">
                  {p}
                </p>
              ))}
            </div>
          )}
          {report.highlights.length > 0 && (
            <section aria-labelledby="an-weekly-highlights">
              <h3 id="an-weekly-highlights" className="mb-1 text-xs font-medium text-slate-500">
                {t('an.weekly.highlights')}
              </h3>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-slate-800 marker:text-slate-400">
                {report.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </section>
          )}
          {report.source === 'template' && <p className="text-xs text-slate-500">{t('an.weekly.templateHint')}</p>}
        </div>
      </Card>
      <Card title={t('an.weekly.metricsTitle')} subtitle={prev ? t('an.weekly.metricsSub') : t('an.weekly.noPrevious')} padded={false}>
        <DataTable columns={columns} rows={REPORT_METRICS} rowKey={(m) => m.key} dense caption={t('an.weekly.metricsTitle')} className="rounded-none border-0" />
      </Card>
    </div>
  );
}

/** Weekly narrative report (LG-FR-72): pick a week (Mondays), generate, read narrative + highlights + metrics. */
export function WeeklyReportTab() {
  const { t, locale } = useI18n();
  const f = useFormat();
  const { depotId, date, today } = useDepot();
  const generate = useWeeklyReport();
  const [weekParam, setWeekParam] = useSearchParamState<string>('week', '');
  // Bumped after a report is stored so the view re-reads the session cache.
  const [, setVersion] = useState(0);
  // Weeks start on Monday (the server normalises week_start the same way); never later than this week.
  const latestWeek = startOfWeek(today);
  const clampWeek = (w: string) => (w > latestWeek ? latestWeek : w);
  const defaultWeek = clampWeek(startOfWeek(date));
  const week = isValidLocalDate(weekParam) ? clampWeek(startOfWeek(weekParam)) : defaultWeek;
  const current = depotId ? reportCache.get(cacheKey(depotId, week, locale)) : undefined;
  const pendingHere = generate.isPending && generate.variables?.week_start === week && generate.variables.depot_id === depotId;

  const setWeek = (w: string) => {
    if (!isValidLocalDate(w)) return;
    const monday = clampWeek(startOfWeek(w));
    setWeekParam(monday === defaultWeek ? '' : monday);
  };

  const run = () => {
    if (!depotId) return;
    const depot = depotId;
    const lang = locale; // the narrative is written in the request language
    // mutateAsync (not per-call callbacks): the report is cached even if the user switched tabs meanwhile.
    // Errors are toasted by the global MutationCache.
    generate.mutateAsync({ depot_id: depot, week_start: week }).then(
      (r) => {
        reportCache.set(cacheKey(depot, week, lang), r);
        reportCache.set(cacheKey(depot, r.week_start, lang), r);
        setVersion((v) => v + 1);
        toast.success(t('an.weekly.generatedToast'));
      },
      () => undefined,
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <Toolbar>
          <IconButton
            variant="secondary"
            label={t('an.weekly.prevWeek')}
            icon={<ChevronLeftIcon className="size-4" />}
            onClick={() => setWeek(addDays(week, -7))}
            disabled={week <= MIN_WEEK}
          />
          <Field label={t('an.weekly.week')} className="w-44">
            <Input
              type="date"
              value={week}
              min={MIN_WEEK}
              max={latestWeek}
              step={7}
              onChange={(e) => e.target.value && setWeek(e.target.value)}
            />
          </Field>
          <IconButton
            variant="secondary"
            label={t('an.weekly.nextWeek')}
            icon={<ChevronRightIcon className="size-4" />}
            onClick={() => setWeek(addDays(week, 7))}
            disabled={week >= latestWeek}
          />
          <span className="num self-center text-sm text-slate-600">
            {t('an.weekly.weekRange', { from: f.date(week), to: f.date(addDays(week, 6)) })}
          </span>
          <div className="ml-auto self-center">
            <Button variant="primary" icon={<FileTextIcon className="size-4" aria-hidden />} loading={pendingHere} disabled={!depotId || generate.isPending} onClick={run}>
              {current ? t('an.weekly.regenerate') : t('an.weekly.generate')}
            </Button>
          </div>
        </Toolbar>
        {week === latestWeek && <Notice tone="neutral" className="mt-3">{t('an.weekly.partialWeek')}</Notice>}
      </Card>
      {current ? (
        <ReportView report={current} />
      ) : pendingHere ? (
        <Card>
          <SkeletonBlock lines={6} />
        </Card>
      ) : (
        <Card>
          <EmptyState
            icon={<FileTextIcon className="size-8" aria-hidden />}
            title={t('an.weekly.emptyTitle')}
            description={t('an.weekly.emptyDesc')}
          />
        </Card>
      )}
    </div>
  );
}
