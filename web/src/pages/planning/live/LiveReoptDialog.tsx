// "Optimalkan ulang rute live" (POST /routes/reoptimize): pick the scope, then review the resulting
// ReoptEvent (auto-applied when it touches few stops, otherwise a proposal to approve, LG-FR-33).
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon, RefreshCwIcon } from 'lucide-react';
import type { ReoptEvent, Route } from '@/api/types';
import { useReoptimizeLiveRoutes } from '@/api/hooks/planning';
import { useReoptEvent } from '@/api/hooks/reopt';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { ReoptEventSummary } from '@/components/domain/ReoptEventSummary';
import { RouteScopePicker, type RouteScope } from '../board/RouteScopePicker';
import { isLiveRoute, reoptCandidates } from '../logic/stops';

type Tone = 'info' | 'warning' | 'danger' | 'success' | 'neutral';

function useOutcome(event: ReoptEvent): { tone: Tone; text: string } {
  const { t } = useI18n();
  switch (event.status) {
    case 'pending_approval':
      return { tone: 'warning', text: t('plan.liveReopt.pending') };
    case 'auto_applied':
    case 'approved':
      return { tone: 'success', text: t('plan.liveReopt.applied') };
    case 'no_change':
      return { tone: 'info', text: t('plan.liveReopt.noChange') };
    case 'failed':
      return { tone: 'danger', text: t('plan.liveReopt.failed') };
    default:
      return { tone: 'neutral', text: t('plan.liveReopt.other') };
  }
}

function Outcome({ event }: { event: ReoptEvent }) {
  const outcome = useOutcome(event);
  return (
    <div className="flex flex-col gap-3">
      <Notice tone={outcome.tone}>{outcome.text}</Notice>
      <ReoptEventSummary event={event} compact />
    </div>
  );
}

export function LiveReoptDialog({ open, onClose, routes }: { open: boolean; onClose: () => void; routes: Route[] }) {
  const { t } = useI18n();
  const { depotId, date } = useDepot();
  const reopt = useReoptimizeLiveRoutes();
  const formId = useId();
  const [scope, setScope] = useState<RouteScope>({ mode: 'all', picked: [] });
  const [submitted, setSubmitted] = useState(false);
  const [resultId, setResultId] = useState<string | null>(null);
  // The cached event follows WS reopt.updated (approved elsewhere, expired…); the mutation result is the fallback.
  const cached = useReoptEvent(resultId);
  const result = resultId ? (cached.data ?? (reopt.data?.id === resultId ? reopt.data : undefined)) : undefined;

  useEffect(() => {
    if (!open) return;
    setScope({ mode: 'all', picked: [] });
    setSubmitted(false);
    setResultId(null);
    reopt.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const candidates = reoptCandidates(routes, 'live');
  const lockedLive = routes.filter((r) => isLiveRoute(r) && r.locked).length;
  const scopeError = submitted && scope.mode === 'pick' && scope.picked.length === 0 ? t('plan.scope.empty') : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!depotId || candidates.length === 0 || (scope.mode === 'pick' && scope.picked.length === 0)) return;
    // Explicit unlocked route_ids (the server also never re-optimizes locked routes, and only accepts today's date).
    const routeIds = scope.mode === 'pick' ? scope.picked : candidates.map((r) => r.id);
    reopt.mutate(
      { depot_id: depotId, date, route_ids: routeIds },
      {
        onSuccess: (ev) => {
          setResultId(ev.id);
          if (ev.status === 'auto_applied') toast.success(t('plan.liveReopt.appliedToast'));
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!reopt.isPending}
      size={result ? 'lg' : 'md'}
      title={result ? t('plan.liveReopt.resultTitle') : t('plan.liveReopt.title')}
      description={result ? undefined : t('plan.liveReopt.description')}
      footer={
        result ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('common.close')}
            </Button>
            {result.status === 'pending_approval' && (
              <Link
                to="/exceptions?tab=approvals"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-sm font-medium text-white shadow-sm hover:bg-blue-800"
              >
                {t('plan.liveReopt.review')}
                <ArrowRightIcon className="size-3.5" aria-hidden />
              </Link>
            )}
          </>
        ) : (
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
              {t('plan.liveReopt.submit')}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <Outcome event={result} />
      ) : (
        <form id={formId} onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Notice tone="info">{t('plan.liveReopt.rules')}</Notice>
          {lockedLive > 0 && <p className="text-xs text-slate-600">{t('plan.liveReopt.lockedSkipped', { count: lockedLive })}</p>}
          {candidates.length === 0 ? (
            <Notice tone="warning">{t('plan.liveReopt.noCandidates')}</Notice>
          ) : (
            <RouteScopePicker
              routes={candidates}
              value={scope}
              onChange={setScope}
              allLabel={t('plan.liveReopt.scopeAll', { count: candidates.length })}
              error={scopeError}
            />
          )}
          {reopt.isPending && <p className="text-xs text-slate-600">{t('plan.liveReopt.computing')}</p>}
        </form>
      )}
    </Dialog>
  );
}
