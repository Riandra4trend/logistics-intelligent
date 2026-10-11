// /orders/import: CSV import wizard (LG-FR-04). 1 upload → 2 dry run (errors per row/column + preview)
// → 3 commit. The same file is sent twice: dry_run=true validates, dry_run=false imports.
import { useState, type ReactNode } from 'react';
import { FileTextIcon, RotateCcwIcon, UploadIcon } from 'lucide-react';
import { useImportOrdersCsv } from '@/api/hooks/orders';
import type { ImportResult } from '@/api/types';
import { errorMessage } from '@/api/client';
import { useDepot } from '@/context/DepotContext';
import { usePermissions } from '@/auth/usePermissions';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { ButtonLink } from './shared/ButtonLink';
import { NoWriteAccess, OrdersBreadcrumb } from './shared/NoWriteAccess';
import { ImportStepper, type ImportStep } from './import/ImportStepper';
import { UploadStep } from './import/UploadStep';
import { ImportSummary } from './import/ImportSummary';
import { ImportErrorsTable } from './import/ImportErrorsTable';
import { ImportPreviewTable } from './import/ImportPreviewTable';

export default function OrderImportPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  if (!canEdit('orders')) return <NoWriteAccess title={t('orders.import.title')} message={t('orders.import.forbidden')} />;
  return <OrderImportWizard />;
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function OrderImportWizard() {
  const { t } = useI18n();
  const f = useFormat();
  const { depot, depotId } = useDepot();
  const validate = useImportOrdersCsv();
  const commit = useImportOrdersCsv();
  const [step, setStep] = useState<ImportStep>(1);
  const [file, setFile] = useState<File | null>(null);
  const [dryRun, setDryRun] = useState<ImportResult | null>(null);
  const [final, setFinal] = useState<ImportResult | null>(null);

  const runValidate = () => {
    if (!file || !depotId) return;
    validate.mutate(
      { file, depotId, dryRun: true },
      {
        onSuccess: (res) => {
          setDryRun(res);
          setStep(2);
          toast.success(t('orders.import.validatedToast', { valid: f.number(res.valid_rows), total: f.number(res.total_rows) }));
        },
      },
    );
  };

  const runCommit = () => {
    if (!file || !depotId) return;
    commit.mutate(
      { file, depotId, dryRun: false },
      {
        onSuccess: (res) => {
          setFinal(res);
          setStep(3);
          toast.success(t('orders.import.doneToast', { created: f.number(res.created), updated: f.number(res.updated) }));
        },
      },
    );
  };

  const startOver = () => {
    validate.reset();
    commit.reset();
    setFile(null);
    setDryRun(null);
    setFinal(null);
    setStep(1);
  };

  const depotLabel = depot ? `${depot.code} · ${depot.name}` : '';

  return (
    <PageContainer>
      <PageHeader breadcrumb={<OrdersBreadcrumb />} title={t('orders.import.title')} subtitle={t('orders.import.subtitle', { depot: depotLabel })} />
      <ImportStepper step={step} />

      {step === 1 && (
        <UploadStep
          file={file}
          onFile={(next) => {
            setFile(next);
            validate.reset();
          }}
          onValidate={runValidate}
          validating={validate.isPending}
          validateError={validate.error}
        />
      )}

      {step === 2 && dryRun && (
        <>
          <ImportSummary result={dryRun} />
          {dryRun.valid_rows === 0 ? (
            <Notice tone="danger" title={t('orders.import.noValidRows')}>
              {t('orders.import.noValidRowsHint')}
            </Notice>
          ) : dryRun.errors.length > 0 ? (
            <Notice tone="warning" title={t('orders.import.partialTitle')}>
              {dryRun.valid_rows === 1 ? t('orders.import.partialNoticeOne') : t('orders.import.partialNotice', { count: f.number(dryRun.valid_rows) })}
            </Notice>
          ) : (
            <Notice tone="success" title={t('orders.import.allValid')} />
          )}
          {commit.isError && (
            <Notice tone="danger" title={t('orders.import.commitFailed')}>
              {errorMessage(commit.error)}
            </Notice>
          )}
          {dryRun.errors.length > 0 && (
            <Section title={t('orders.import.errorsTitle')} subtitle={t('orders.import.errorsHint')}>
              <ImportErrorsTable errors={dryRun.errors} />
            </Section>
          )}
          <Section title={t('orders.import.previewTitle', { count: dryRun.preview.length })} subtitle={t('orders.import.previewHint')}>
            <ImportPreviewTable preview={dryRun.preview} />
          </Section>
          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 lg:-mx-5 lg:px-5">
            {file && (
              <span className="mr-auto inline-flex min-w-0 items-center gap-1.5 text-sm text-slate-600">
                <FileTextIcon className="size-4 shrink-0 text-slate-400" aria-hidden />
                <span className="truncate">{file.name}</span>
              </span>
            )}
            <Button icon={<RotateCcwIcon className="size-4" aria-hidden />} onClick={startOver} disabled={commit.isPending}>
              {t('orders.import.reupload')}
            </Button>
            <Button
              variant="primary"
              icon={<UploadIcon className="size-4" aria-hidden />}
              disabled={dryRun.valid_rows === 0}
              loading={commit.isPending}
              onClick={runCommit}
              title={dryRun.valid_rows === 0 ? t('orders.import.noValidRows') : undefined}
            >
              {dryRun.valid_rows === 1 ? t('orders.import.commitOne') : t('orders.import.commit', { count: f.number(dryRun.valid_rows) })}
            </Button>
          </div>
        </>
      )}

      {step === 3 && final && (
        <>
          <Notice tone="success" title={t('orders.import.done')}>
            {t('orders.import.doneBody', { file: file?.name ?? '', depot: depotLabel })}
          </Notice>
          <ImportSummary result={final} />
          {final.errors.length > 0 && (
            <Section title={t('orders.import.errorsTitle')} subtitle={t('orders.import.skippedHint')}>
              <ImportErrorsTable errors={final.errors} />
            </Section>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink to="/orders?all_dates=1" variant="primary">
              {t('orders.import.viewOrders')}
            </ButtonLink>
            <Button icon={<RotateCcwIcon className="size-4" aria-hidden />} onClick={startOver}>
              {t('orders.import.another')}
            </Button>
          </div>
        </>
      )}
    </PageContainer>
  );
}
