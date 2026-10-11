import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_REPLAY_SPEED, advanceClock, clampTime, type ReplaySpeed, type TimeBounds } from './replayMath';

export interface ReplayClock {
  /** Replay instant (epoch ms), always inside the bounds. */
  time: number;
  playing: boolean;
  speed: ReplaySpeed;
  playable: boolean;
  toggle: () => void;
  pause: () => void;
  seek: (t: number) => void;
  restart: () => void;
  setSpeed: (s: ReplaySpeed) => void;
}

/** Playback clock driven by requestAnimationFrame (speed × wall time); stops at the end. */
export function useReplayClock(bounds: TimeBounds): ReplayClock {
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const [time, setTime] = useState(bounds.start);
  const timeRef = useRef(bounds.start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(DEFAULT_REPLAY_SPEED);
  const playable = bounds.end > bounds.start;

  const seek = useCallback((t: number) => {
    const next = clampTime(t, boundsRef.current);
    timeRef.current = next;
    setTime(next);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      const elapsed = last === null ? 0 : now - last;
      last = now;
      const next = advanceClock(timeRef.current, elapsed, speed, boundsRef.current);
      timeRef.current = next;
      setTime(next);
      if (next >= boundsRef.current.end) {
        setPlaying(false);
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, speed]);

  const pause = useCallback(() => setPlaying(false), []);

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const toggle = useCallback(() => {
    if (playingRef.current) {
      setPlaying(false);
      return;
    }
    const b = boundsRef.current;
    if (b.end <= b.start) return;
    // At the end: play again from the start.
    if (timeRef.current >= b.end) {
      timeRef.current = b.start;
      setTime(b.start);
    }
    setPlaying(true);
  }, []);

  const restart = useCallback(() => seek(boundsRef.current.start), [seek]);

  return { time: clampTime(time, bounds), playing, speed, playable, toggle, pause, seek, restart, setSpeed };
}
