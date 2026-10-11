// Step 1: choose the CSV, download the template, see the expected columns.
import { useState } from 'react';
import { DownloadIcon, ListChecksIcon } from 'lucide-react';
import { downloadOrderCsvTemplate } from '@/api/hooks/orders';
import { useServiceTypes } from '@/api/hooks/master';
import { errorMessage } from '@/api/client';
import { Card } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FileDrop, Notice } from '@/components/ui/misc';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { CSV_COLUMNS, isCsvFile, type CsvColumn } from './csvColumns';

export function UploadStep({
  file,
  onFile,
  onValidate,
  validating,
  validateError,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  onValidate: () => void;
  validating: boolean;
  /** Error of the last dry run (file-level problems such as a missing header). */
  validateError: unknown;
}) {
  const { t } = useI18n();
  const [fileError, setFileError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const serviceTypes = useServiceTypes();
  const codes = (serviceTypes.data ?? [])
    .filter((s) => s.is_active)
    .map((s) => s.code)
    .join(', ');

  const pick = (f: File | null) => {
    if (f && !isCsvFile(f)) {
      setFileError(t('orders.import.notCsv'));
      onFile(null);
      return;
    }
    setFileError(null);
    onFile(f);
  };

  const downloadTemplate = async () => {
    setDownloading(true);
    try {
      await downloadOrderCsvTemplate();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  const columns: Column<CsvColumn>[] = [
    { key: 'name', header: t('orders.import.col.name'), className: 'w-40', cell: (c) => <span className="font-mono text-xs">{c.name}</span> },
    {
      key: 'required',
      header: t('orders.import.col.required'),
      className: 'w-24',
      cell: (c) => (c.required ? <Badge tone="accent">{t('orders.import.required')}</Badge> : <span className="text-xs text-slate-500">{t('common.optional')}</span>),
    },
    {
      key: 'description',
      header: t('orders.import.col.description'),
      cell: (c) => <span className="text-slate-700">{t(`orders.import.colDesc.${c.name}`, { codes: codes || EMPTY })}</span>,
    },
  ];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Card title={t('orders.import.uploadTitle')}>
        <div className="flex flex-col gap-3">
          <FileDrop
            accept=".csv,text/csv"
            file={file}
            onFile={pick}
            label={t('orders.import.chooseFile')}
            hint={t('orders.import.dropHint')}
            disabled={validating}
          />
          {fileError && (
            <p role="alert" className="text-xs text-red-700">
              {fileError}
            </p>
          )}
          {validateError != null && !validating && (
            <Notice tone="danger" title={t('orders.import.validateFailed')}>
              {errorMessage(validateError)}
            </Notice>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button icon={<DownloadIcon className="size-4" aria-hidden />} loading={downloading} onClick={() => void downloadTemplate()}>
              {t('orders.import.template')}
            </Button>
            <Button variant="primary" icon={<ListChecksIcon className="size-4" aria-hidden />} disabled={!file} loading={validating} onClick={onValidate}>
              {t('orders.import.validate')}
            </Button>
          </div>
          <p className="text-xs text-slate-500">{t('orders.import.dryRunHint')}</p>
        </div>
      </Card>
      <section className="flex min-w-0 flex-col gap-2" aria-labelledby="csv-columns-title">
        <div>
          <h2 id="csv-columns-title" className="text-sm font-semibold text-slate-900">
            {t('orders.import.columnsTitle')}
          </h2>
          <p className="text-xs text-slate-500">{t('orders.import.columnsHint')}</p>
        </div>
        <DataTable dense stickyHeader={false} columns={columns} rows={[...CSV_COLUMNS]} rowKey={(c) => c.name} caption={t('orders.import.columnsTitle')} />
      </section>
    </div>
  );
}
