// Global toast store usable from React and non-React code (query client, WebSocket).
export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  description?: string;
  action?: ToastAction;
  /** ms; 0 = sticky until dismissed */
  duration: number;
}

type Listener = () => void;

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<Listener>();
const timers = new Map<number, number>();

function emit() {
  for (const l of [...listeners]) l();
}

function dismiss(id: number) {
  const t = timers.get(id);
  if (t !== undefined && typeof window !== 'undefined') window.clearTimeout(t);
  timers.delete(id);
  const next = items.filter((i) => i.id !== id);
  if (next.length !== items.length) {
    items = next;
    emit();
  }
}

interface ToastOptions {
  description?: string;
  action?: ToastAction;
  duration?: number;
  /** Replace an existing toast with the same message instead of stacking duplicates. */
  dedupe?: boolean;
}

function push(tone: ToastTone, message: string, opts: ToastOptions = {}): number {
  const dedupe = opts.dedupe ?? true;
  if (dedupe) {
    const existing = items.find((i) => i.message === message && i.tone === tone);
    if (existing) dismiss(existing.id);
  }
  const id = ++seq;
  const duration = opts.duration ?? (tone === 'error' ? 8000 : tone === 'warning' ? 7000 : 4000);
  items = [...items.slice(-4), { id, tone, message, description: opts.description, action: opts.action, duration }];
  emit();
  if (duration > 0 && typeof window !== 'undefined') {
    timers.set(id, window.setTimeout(() => dismiss(id), duration));
  }
  return id;
}

export const toast = {
  success: (message: string, opts?: ToastOptions) => push('success', message, opts),
  error: (message: string, opts?: ToastOptions) => push('error', message, opts),
  warning: (message: string, opts?: ToastOptions) => push('warning', message, opts),
  info: (message: string, opts?: ToastOptions) => push('info', message, opts),
  dismiss,
  getAll: () => items,
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
