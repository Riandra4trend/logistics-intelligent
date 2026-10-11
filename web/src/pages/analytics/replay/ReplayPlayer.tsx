import { useId, type KeyboardEvent } from 'react';
import { PauseIcon, PlayIcon, RotateCcwIcon } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { REPLAY_SPEEDS, clockLabel, type ReplaySpeed, type TimeBounds } from './replayMath';
import type { ReplayClock } from './useReplayClock';

/** Keyboard steps of the time slider (seconds): arrows 30 s (Shift: 5 min), Page keys 15 min. */
const STEP_S = 30;
const STEP_SHIFT_S = 300;
const PAGE_S = 900;

/** Play / pause, restart, speed and a keyboard-accessible time slider. */
export function ReplayPlayer({ clock, bounds, tz }: { clock: ReplayClock; bounds: TimeBounds; tz: string }) {
  const { t } = useI18n();
  const sliderId = useId();
  const hintId = useId();
  const total = Math.max(0, Math.round((bounds.end - bounds.start) / 1000));
  const value = Math.min(total, Math.max(0, Math.round((clock.time - bounds.start) / 1000)));
  const now = clockLabel(clock.time, tz);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    let deltaS: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        deltaS = e.shiftKey ? STEP_SHIFT_S : STEP_S;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        deltaS = -(e.shiftKey ? STEP_SHIFT_S : STEP_S);
        break;
      case 'PageUp':
        deltaS = PAGE_S;
        break;
      case 'PageDown':
        deltaS = -PAGE_S;
        break;
      case 'Home':
        e.preventDefault();
        clock.seek(bounds.start);
        return;
      case 'End':
        e.preventDefault();
        clock.seek(bounds.end);
        return;
      default:
        return;
    }
    e.preventDefault();
    clock.seek(clock.time + deltaS * 1000);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          icon={clock.playing ? <PauseIcon className="size-3.5" aria-hidden /> : <PlayIcon className="size-3.5" aria-hidden />}
          onClick={clock.toggle}
          disabled={!clock.playable}
          className="w-24"
        >
          {clock.playing ? t('replay.pause') : t('replay.play')}
        </Button>
        <IconButton
          size="sm"
          variant="secondary"
          label={t('replay.restart')}
          icon={<RotateCcwIcon className="size-3.5" />}
          onClick={clock.restart}
          disabled={!clock.playable}
        />
        <p className="num text-sm text-slate-500">
          <span className="font-semibold text-slate-900">{now}</span> / {clockLabel(bounds.end, tz)}
        </p>
        <Segmented
          size="sm"
          className="ml-auto"
          label={t('replay.speed')}
          value={String(clock.speed)}
          onChange={(v) => clock.setSpeed(Number(v) as ReplaySpeed)}
          options={REPLAY_SPEEDS.map((s) => ({ value: String(s), label: `${s}×`, title: t('replay.speedTitle', { speed: s }) }))}
        />
      </div>
      <label htmlFor={sliderId} className="sr-only">
        {t('replay.slider')}
      </label>
      <input
        id={sliderId}
        type="range"
        min={0}
        max={total}
        step={1}
        value={value}
        disabled={!clock.playable}
        aria-valuetext={now}
        aria-describedby={hintId}
        onChange={(e) => clock.seek(bounds.start + Number(e.target.value) * 1000)}
        onKeyDown={onKeyDown}
        className="h-5 w-full cursor-pointer accent-blue-700 disabled:cursor-not-allowed"
      />
      <div className="num flex justify-between text-2xs text-slate-500" aria-hidden>
        <span>{clockLabel(bounds.start, tz)}</span>
        <span>{clockLabel(bounds.end, tz)}</span>
      </div>
      <p id={hintId} className="text-xs text-slate-500">
        {t('replay.keysHint')}
      </p>
    </div>
  );
}
