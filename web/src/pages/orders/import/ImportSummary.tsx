// Counters of an ImportResult: dry run (what would happen) or commit (what happened).
import type { ImportResult } from '@/api/types';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';

export function ImportSummary({ result }: { result: ImportResult }) {
  const { t } = useI18n();
  const f = useFormat();
  const errorRows = new Set(result.errors.map((e) => e.row)).size;
  const errorsSub =
    result.errors.length === 1 ? t('orders.import.summary.errorCountOne') : t('orders.import.summary.errorCount', { count: f.number(result.errors.length) });

  if (result.dry_run) {
    return (
      <KpiGrid cols={4}>
        <KpiCard label={t('orders.import.summary.total')} value={f.number(result.total_rows)} />
        <KpiCard label={t('orders.import.summary.valid')} value={f.number(result.valid_rows)} tone={result.valid_rows > 0 ? 'good' : 'bad'} />
        <KpiCard label={t('orders.import.summary.invalidRows')} value={f.number(errorRows)} sub={errorsSub} tone={errorRows > 0 ? 'warn' : 'default'} />
        <KpiCard label={t('orders.import.summary.duplicates')} value={f.number(result.duplicates)} sub={t('orders.import.summary.duplicatesHint')} />
      </KpiGrid>
    );
  }
  return (
    <KpiGrid cols={4}>
      <KpiCard label={t('orders.import.summary.created')} value={f.number(result.created)} tone={result.created > 0 ? 'good' : 'default'} />
      <KpiCard label={t('orders.import.summary.updated')} value={f.number(result.updated)} />
      <KpiCard label={t('orders.import.summary.duplicates')} value={f.number(result.duplicates)} sub={t('orders.import.summary.duplicatesHint')} />
      <KpiCard label={t('orders.import.summary.invalidRows')} value={f.number(errorRows)} sub={errorsSub} tone={errorRows > 0 ? 'warn' : 'default'} />
    </KpiGrid>
  );
}
