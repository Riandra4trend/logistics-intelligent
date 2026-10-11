// "Re-optimise unlocked" for a draft plan (POST /plans/{id}/reoptimize): locked routes and stops are kept,
// the rest is solved again; the plan goes back to queued and the progress panel takes over.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import type { Plan, Route } from '@/api/types';
import { useReoptimizePlan } from '@/api/hooks/planning';
import { isApiRequestError } from '@/api/client';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { TIME_LIMIT_DEFAULT, TIME_LIMIT_MAX, TIME_LIMIT_MIN, timeLimitOf } from '../logic/params';
import { lockSummary, reoptCandidates } from '../logic/stops';
import { RouteScopePicker, type RouteScope } from '../board/RouteScopePicker';

export function ReoptimizePlanDialog({ open, onClose, plan, routes }: { open: boolean; onClose: () => void; plan: Plan; routes: Route[] }) {
  const { t } = useI18n();
  const reopt = useReoptimizePlan();
  const formId = useId();
  const defaultLimit = String(plan.params?.time_limit_s ?? TIME_LIMIT_DEFAULT);
  const [scope, setScope] = useState<RouteScope>({ mode: 'all', picked: [] });
  const [timeLimit, setTimeLimit] = useState(defaultLimit);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScope({ mode: 'all', picked: [] });
    setTimeLimit(defaultLimit);
    setSubmitted(false);
    reopt.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const candidates = reoptCandidates(routes, 'plan');
  const locks = lockSummary(routes);
  const limit = timeLimitOf({ timeLimit });
  const serverErrors = isApiRequestError(reopt.error) ? reopt.error.fieldErrors : {};
  const limitError = submitted && limit === null ? t('plan.dialog.timeLimitError', { min: TIME_LIMIT_MIN, max: TIME_LIMIT_MAX }) : (serverErrors.time_limit_s ?? null);
  const scopeError = submitted && scope.mode === 'pick' && scope.picked.length === 0 ? t('plan.scope.empty') : (serverErrors.route_ids ?? null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (limit === null || candidates.length === 0 || (scope.mode === 'pick' && scope.picked.length === 0)) return;
    reopt.mutate(
      { id: plan.id, body: { time_limit_s: limit, ...(scope.mode === 'pick' ? { route_ids: scope.picked } : {}) } },
      {
        onSuccess: () => {
          toast.success(t('plan.reopt.started'));
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!reopt.isPending}
      title={t('plan.reopt.title')}
      description={t('plan.reopt.description')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={reopt.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={reopt.isPending}
            disabled={candidates.length === 0}
            icon={<RefreshCwIcon className="size-3.5" aria-hidden />}
          >
            {t('plan.reopt.submit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Notice tone="info">{t('plan.reopt.locksKept', { routes: locks.lockedRoutes, stops: locks.lockedStops })}</Notice>
        {candidates.length === 0 ? (
          <Notice tone="warning">{t('plan.reopt.allLocked')}</Notice>
        ) : (
          <RouteScopePicker
            routes={candidates}
            value={scope}
            onChange={setScope}
            allLabel={t('plan.reopt.scopeAll', { count: candidates.length })}
            error={scopeError}
          />
        )}
        <Field label={t('plan.dialog.timeLimit')} hint={t('plan.dialog.timeLimitHint', { min: TIME_LIMIT_MIN, max: TIME_LIMIT_MAX, def: TIME_LIMIT_DEFAULT })} error={limitError}>
          <Input
            type="number"
            inputMode="numeric"
            min={TIME_LIMIT_MIN}
            max={TIME_LIMIT_MAX}
            step={1}
            className="max-w-40"
            value={timeLimit}
            onChange={(e) => setTimeLimit(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}
