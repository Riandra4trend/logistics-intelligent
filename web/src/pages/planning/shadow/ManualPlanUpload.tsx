// Shadow planning, step 1: upload the dispatcher's manual plan (POST /plans/import-manual, CSV with
// external_ref,driver_employee_code,sequence) so it can be compared with the optimizer's plan.
import { useState, type FormEvent } from 'react';
import { DownloadIcon, FileUpIcon } from 'lucide-react';
import type { Plan, Wave } from '@/api/types';
import { useImportManualPlan } from '@/api/hooks/planning';
import { isApiRequestError } from '@/api/client';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Button } from '@/components/ui/Button';
import { Field, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { FileDrop, Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';

export const MANUAL_PLAN_COLUMNS = ['external_ref', 'driver_employee_code', 'sequence'] as const;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

function downloadTemplate() {
  const blob = new Blob([`${MANUAL_PLAN_COLUMNS.join(',')}\n`], { type: 'text/csv;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = 'rencana-manual.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function ManualPlanUpload({ waves, onImported }: { waves: Wave[]; onImported: (plan: Plan) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const { depotId, date } = useDepot();
  const importPlan = useImportManualPlan();
  const [file, setFile] = useState<File | null>(null);
  const [waveId, setWaveId] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [last, setLast] = useState<Plan | null>(null);
  const editAllowed = canEdit('planning');

  const fileError = submitted && !file ? t('plan.shadow.fileRequired') : file && file.size > MAX_UPLOAD_BYTES ? t('plan.shadow.fileTooLarge') : null;
  const server = isApiRequestError(importPlan.error) ? importPlan.error.fieldErrors : {};

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!depotId || !file || file.size > MAX_UPLOAD_BYTES) return;
    importPlan.mutate(
      { file, depot_id: depotId, date, wave_id: waveId || null },
      {
        onSuccess: (plan) => {
          toast.success(t('plan.shadow.imported', { routes: plan.routes.length }));
          setLast(plan);
          setFile(null);
          setSubmitted(false);
          onImported(plan);
        },
      },
    );
  };

  return (
    <Card title={t('plan.shadow.uploadTitle')} subtitle={t('plan.shadow.uploadSubtitle', { date: f.date(date) })}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-slate-600">{t('plan.shadow.uploadHint')}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span>{t('plan.shadow.columns')}</span>
          {MANUAL_PLAN_COLUMNS.map((c) => (
            <code key={c} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-2xs text-slate-800">
              {c}
            </code>
          ))}
          <Button size="xs" variant="link" icon={<DownloadIcon className="size-3" aria-hidden />} onClick={downloadTemplate}>
            {t('plan.shadow.template')}
          </Button>
        </div>
        <FileDrop
          accept=".csv,text/csv"
          file={file}
          onFile={(next) => {
            setFile(next);
            importPlan.reset();
          }}
          label={t('plan.shadow.pickFile')}
          hint={t('plan.shadow.dropHint')}
          disabled={!editAllowed || importPlan.isPending}
        />
        {(fileError || server.file) && (
          <p role="alert" className="text-xs text-red-700">
            {fileError ?? server.file}
          </p>
        )}
        <Field label={t('plan.shadow.wave')} optionalLabel={t('common.optional')} hint={t('plan.shadow.waveHint')} error={server.wave_id ?? null}>
          <Select
            value={waveId}
            onChange={(e) => setWaveId(e.target.value)}
            disabled={!editAllowed}
            placeholder={t('plan.shadow.noWave')}
            options={waves.map((w) => ({ value: w.id, label: `${w.name} · ${f.time(w.start_at)}` }))}
          />
        </Field>
        {editAllowed ? (
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={importPlan.isPending} icon={<FileUpIcon className="size-4" aria-hidden />}>
              {t('plan.shadow.submit')}
            </Button>
          </div>
        ) : (
          <Notice tone="neutral">{t('common.readOnlyHint')}</Notice>
        )}
        {last && last.warnings.length > 0 && (
          <Notice tone="warning" title={t('plan.shadow.importWarnings', { count: last.warnings.length })}>
            <ul className="scrollbar-thin max-h-40 list-disc overflow-y-auto pl-4">
              {last.warnings.map((w, i) => (
                <li key={`${i}-${w}`}>{w}</li>
              ))}
            </ul>
          </Notice>
        )}
      </form>
    </Card>
  );
}
