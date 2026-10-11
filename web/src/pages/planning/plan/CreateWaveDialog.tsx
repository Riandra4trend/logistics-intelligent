// Ad-hoc wave for the operating date (POST /waves) when the depot has no wave templates for it.
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { Wave } from '@/api/types';
import { useCreateWave } from '@/api/hooks/planning';
import { isApiRequestError } from '@/api/client';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { toast } from '@/components/ui/toast';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function CreateWaveDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (wave: Wave) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const { depotId, date } = useDepot();
  const createWave = useCreateWave();
  const formId = useId();
  const [name, setName] = useState('');
  const [cutoff, setCutoff] = useState('');
  const [start, setStart] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setCutoff('');
    setStart('');
    setSubmitted(false);
    createWave.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const server = isApiRequestError(createWave.error) ? createWave.error.fieldErrors : {};
  const nameError = submitted && name.trim() === '' ? t('common.required') : (server.name ?? null);
  const cutoffError = submitted && !TIME_RE.test(cutoff) ? t('plan.wave.timeError') : (server.cutoff_time ?? null);
  let startError = submitted && !TIME_RE.test(start) ? t('plan.wave.timeError') : (server.start_time ?? null);
  if (!startError && submitted && TIME_RE.test(cutoff) && TIME_RE.test(start) && cutoff > start) startError = t('plan.wave.orderError');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!depotId || name.trim() === '' || !TIME_RE.test(cutoff) || !TIME_RE.test(start) || cutoff > start) return;
    createWave.mutate(
      { depot_id: depotId, date, name: name.trim(), cutoff_time: cutoff, start_time: start },
      {
        onSuccess: (wave) => {
          toast.success(t('plan.wave.created', { name: wave.name }));
          onCreated(wave);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!createWave.isPending}
      size="sm"
      title={t('plan.wave.createTitle')}
      description={t('plan.wave.createDescription', { date: f.date(date, 'long') })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={createWave.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={createWave.isPending}>
            {t('plan.wave.createSubmit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('common.name')} required error={nameError}>
          <Input value={name} maxLength={60} placeholder={t('plan.wave.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('plan.wave.cutoffLabel')} required error={cutoffError} hint={t('plan.wave.cutoffHint')}>
            <Input type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
          </Field>
          <Field label={t('plan.wave.startLabel')} required error={startError}>
            <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}
