import { memo } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import { SourceBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { Spinner } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { plainAnswer, type ChatAnswer, type ChatTurn } from './chat';
import { ToolCallsPanel } from './ToolCallsPanel';

function AnswerView({ answer }: { answer: ChatAnswer }) {
  const { t } = useI18n();
  const f = useFormat();
  const text = plainAnswer(answer.text);
  return (
    <div className="max-w-full rounded-lg border border-slate-200 bg-white sm:max-w-[90%]">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <p className="text-xs text-slate-500">
          <span className="font-medium text-slate-700">{t('ask.assistant')}</span>
          <span className="num"> · {f.time(answer.at)}</span>
        </p>
        <SourceBadge source={answer.source} label={t(`enum.explanationSource.${answer.source}`)} />
      </div>
      {/* Plain text only: the answer is never interpreted as HTML or Markdown. */}
      <p className="px-3 py-2 text-sm leading-6 break-words whitespace-pre-wrap text-slate-900">{text || t('ask.emptyAnswer')}</p>
      <ToolCallsPanel calls={answer.toolCalls} />
    </div>
  );
}

/** One question with its answer, a pending indicator or an inline error with retry. */
export const TurnView = memo(function TurnView({
  turn,
  onRetry,
  retryDisabled,
}: {
  turn: ChatTurn;
  onRetry: (turn: ChatTurn) => void;
  retryDisabled: boolean;
}) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <article className="flex flex-col gap-2" aria-label={t('ask.turnLabel', { time: f.time(turn.askedAt) })}>
      <div className="flex justify-end">
        <div className="max-w-[90%] rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 sm:max-w-[75%]">
          <p className="text-sm break-words whitespace-pre-wrap text-slate-900">{turn.question}</p>
          <p className="mt-1 text-right text-xs text-slate-500">
            {t('ask.you')}
            <span className="num"> · {f.time(turn.askedAt)}</span>
          </p>
        </div>
      </div>
      {turn.status === 'pending' && (
        <div className="px-1">
          <Spinner label={t('ask.thinking')} />
        </div>
      )}
      {turn.status === 'error' && (
        <Notice
          tone="danger"
          title={t('ask.errorTitle')}
          className="sm:max-w-[90%]"
          action={
            <Button size="sm" variant="secondary" icon={<RefreshCwIcon className="size-3.5" aria-hidden />} disabled={retryDisabled} onClick={() => onRetry(turn)}>
              {t('common.retry')}
            </Button>
          }
        >
          {turn.interrupted ? t('ask.interrupted') : (turn.error ?? t('ask.errorGeneric'))}
        </Notice>
      )}
      {turn.status === 'done' && turn.answer && <AnswerView answer={turn.answer} />}
    </article>
  );
});
