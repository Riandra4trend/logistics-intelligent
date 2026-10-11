// "Ask ops" (LG-FR-63): chat over the analytics API (Gemini function calling, keyword fallback).
// The conversation is kept per depot in sessionStorage; previous answered turns are sent as history.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { EyeOffIcon, MessageSquareTextIcon, SendHorizontalIcon, Trash2Icon } from 'lucide-react';
import { useAskOps } from '@/api/hooks/monitor';
import { errorMessage } from '@/api/client';
import { usePermissions } from '@/auth/usePermissions';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Textarea } from '@/components/ui/form';
import { PageHeader } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { cn } from '@/components/ui/cn';
import { toast } from '@/components/ui/toast';
import { useDepot } from '@/context/DepotContext';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import {
  answerFromResponse,
  buildHistory,
  newTurnId,
  parseStoredTurns,
  QUESTION_MAX,
  serializeTurns,
  storageKey,
  validateQuestion,
  type ChatTurn,
} from './chat';
import { TurnView } from './TurnView';

/** Starter questions (PRD LG-FR-63 example first); each maps to one of the analytics tools. */
const SUGGESTIONS: TKey[] = [
  'ask.suggest.lateDrivers',
  'ask.suggest.failureReasons',
  'ask.suggest.liveStatus',
  'ask.suggest.routeEfficiency',
  'ask.suggest.onTime',
  'ask.suggest.failedDrivers',
];

function loadTurns(depotId: string | null): ChatTurn[] {
  if (!depotId) return [];
  try {
    return parseStoredTurns(window.sessionStorage.getItem(storageKey(depotId)));
  } catch {
    return [];
  }
}

function saveTurns(depotId: string | null, turns: ChatTurn[]) {
  if (!depotId) return;
  try {
    const key = storageKey(depotId);
    if (turns.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, serializeTurns(turns));
  } catch {
    // storage full or unavailable (private mode): the chat still works for this page view
  }
}

/** LG-FR-63 */
export default function AskOpsPage() {
  const { depotId } = useDepot();
  // One conversation per depot: switching depots remounts the chat with that depot's history.
  return <AskOpsChat key={depotId ?? 'none'} depotId={depotId} />;
}

function AskOpsChat({ depotId }: { depotId: string | null }) {
  const { t } = useI18n();
  const { depot } = useDepot();
  const { can } = usePermissions();
  const confirm = useConfirm();
  const ask = useAskOps();
  const [turns, setTurns] = useState<ChatTurn[]>(() => loadTurns(depotId));
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const hintId = useId();
  const busy = ask.isPending || turns.some((x) => x.status === 'pending');

  useEffect(() => saveTurns(depotId, turns), [depotId, turns]);

  // Keep the newest message in view when a turn is added or answered.
  const last = turns[turns.length - 1];
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [turns.length, last?.status]);

  const send = useCallback(
    (question: string, retryOf?: ChatTurn) => {
      const q = question.trim();
      if (!depotId || busy || validateQuestion(q)) return;
      const index = retryOf ? turns.findIndex((x) => x.id === retryOf.id) : turns.length;
      if (index < 0) return;
      // History = the answered turns before this question (never the question itself).
      const history = buildHistory(turns.slice(0, index));
      const turn: ChatTurn = retryOf
        ? { ...retryOf, status: 'pending', error: null, interrupted: false }
        : { id: newTurnId(), question: q, askedAt: new Date().toISOString(), status: 'pending', answer: null, error: null };
      const id = turn.id;
      setTurns((prev) => (retryOf ? prev.map((x) => (x.id === id ? turn : x)) : [...prev, turn]));
      if (!retryOf) setDraft('');
      ask.mutate(
        { question: q, depot_id: depotId, history },
        {
          onSuccess: (res) => {
            const answer = answerFromResponse(res, new Date().toISOString());
            setTurns((prev) => prev.map((x) => (x.id === id ? { ...x, status: 'done', answer, error: null, interrupted: false } : x)));
          },
          onError: (e) => {
            setTurns((prev) => prev.map((x) => (x.id === id ? { ...x, status: 'error', error: errorMessage(e), interrupted: false } : x)));
          },
        },
      );
    },
    [ask, busy, depotId, turns],
  );

  const retry = useCallback((turn: ChatTurn) => send(turn.question, turn), [send]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(draft);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter adds a line; never send while an IME composition is open.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send(draft);
  };

  const pick = (question: string) => {
    send(question);
    inputRef.current?.focus();
  };

  const clear = async () => {
    const ok = await confirm({
      title: t('ask.clearConfirmTitle'),
      message: t('ask.clearConfirmBody'),
      tone: 'danger',
      confirmLabel: t('ask.clear'),
    });
    if (!ok) return;
    setTurns([]);
    toast.success(t('ask.clearedToast'));
  };

  const problem = validateQuestion(draft);
  const tooLong = problem === 'long';
  const canSend = !!depotId && !busy && problem === null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-4 pt-4 lg:px-5">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
          <PageHeader
            title={t('ask.title')}
            subtitle={t('ask.subtitle', { depot: depot?.name ?? EMPTY })}
            actions={
              <Button variant="secondary" icon={<Trash2Icon className="size-4" aria-hidden />} disabled={turns.length === 0 || busy} onClick={() => void clear()}>
                {t('ask.clear')}
              </Button>
            }
          />
          {!can('analyticsNamed') && (
            <Notice tone="info" icon={<EyeOffIcon className="size-4" aria-hidden />} title={t('ask.aggregateTitle')}>
              {t('ask.aggregateBody')}
            </Notice>
          )}
        </div>
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 lg:px-5">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 py-4">
          {turns.length === 0 && (
            <section aria-labelledby={`${inputId}-starter`} className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <MessageSquareTextIcon className="mt-0.5 size-5 shrink-0 text-slate-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <h2 id={`${inputId}-starter`} className="text-sm font-semibold text-slate-900">
                    {t('ask.starterTitle')}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">{t('ask.starterHint')}</p>
                  <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {SUGGESTIONS.map((key) => (
                      <li key={key}>
                        <button
                          type="button"
                          disabled={!depotId || busy}
                          onClick={() => pick(t(key))}
                          className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {t(key)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          )}
          <div role="log" aria-live="polite" aria-label={t('ask.logLabel')} className="flex flex-col gap-5">
            {turns.map((turn) => (
              <TurnView key={turn.id} turn={turn} onRetry={retry} retryDisabled={busy} />
            ))}
          </div>
          <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white px-4 lg:px-5">
        <form onSubmit={submit} className="mx-auto w-full max-w-4xl py-3" noValidate>
          <label htmlFor={inputId} className="sr-only">
            {t('ask.inputLabel')}
          </label>
          <div className="flex items-end gap-2">
            <Textarea
              ref={inputRef}
              id={inputId}
              value={draft}
              rows={2}
              maxLength={QUESTION_MAX}
              placeholder={t('ask.placeholder')}
              invalid={tooLong}
              aria-describedby={hintId}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              className="max-h-40 min-h-16 resize-y"
            />
            <Button type="submit" variant="primary" size="lg" icon={<SendHorizontalIcon className="size-4" aria-hidden />} loading={ask.isPending} disabled={!canSend}>
              {t('common.send')}
            </Button>
          </div>
          <div id={hintId} className="mt-1 flex items-center justify-between gap-3 text-xs text-slate-500">
            <span>{tooLong ? <span className="text-red-700">{t('ask.tooLong', { max: QUESTION_MAX })}</span> : t('ask.keyHint')}</span>
            <span className={cn('num shrink-0', tooLong && 'text-red-700')}>{t('ask.counter', { count: draft.trim().length, max: QUESTION_MAX })}</span>
          </div>
        </form>
      </div>
    </div>
  );
}
