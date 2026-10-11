// 1 Upload → 2 Validate (dry run) → 3 Import.
import { CheckIcon } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';

export type ImportStep = 1 | 2 | 3;

export function ImportStepper({ step }: { step: ImportStep }) {
  const { t } = useI18n();
  const steps = [t('orders.import.step.upload'), t('orders.import.step.validate'), t('orders.import.step.commit')];
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-label={t('orders.import.stepsLabel')}>
      {steps.map((label, i) => {
        const n = (i + 1) as ImportStep;
        const done = n < step;
        const current = n === step;
        return (
          <li key={label} className="flex items-center gap-2" aria-current={current ? 'step' : undefined}>
            <span
              className={cn(
                'num grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold',
                done && 'bg-blue-700 text-white',
                current && 'border-2 border-blue-700 text-blue-800',
                !done && !current && 'border border-slate-300 text-slate-500',
              )}
              aria-hidden
            >
              {done ? <CheckIcon className="size-3.5" /> : n}
            </span>
            <span className={cn(current ? 'font-semibold text-slate-900' : done ? 'text-slate-700' : 'text-slate-500')}>
              <span className="sr-only">{t('orders.import.stepN', { n, total: steps.length })} </span>
              {label}
            </span>
            {i < steps.length - 1 && <span aria-hidden className="mx-1 h-px w-8 bg-slate-300" />}
          </li>
        );
      })}
    </ol>
  );
}
