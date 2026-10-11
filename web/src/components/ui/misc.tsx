import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { CheckIcon, CopyIcon, FileUpIcon } from 'lucide-react';
import { Button, IconButton } from './Button';
import { cn } from './cn';
import { toast } from './toast';
import { translate } from '@/i18n/core';

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for non-secure contexts
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Copy button with success / failure toast. */
export function CopyButton({ text, label, size = 'sm', iconOnly }: { text: string; label?: string; size?: 'xs' | 'sm' | 'md'; iconOnly?: boolean }) {
  const [done, setDone] = useState(false);
  const onCopy = async () => {
    const ok = await copyToClipboard(text);
    if (ok) {
      toast.success(translate('common.copied'));
      setDone(true);
      window.setTimeout(() => setDone(false), 1500);
    } else {
      toast.error(translate('common.copyFailed'));
    }
  };
  const icon = done ? <CheckIcon className="size-3.5 text-green-600" /> : <CopyIcon className="size-3.5" />;
  if (iconOnly) return <IconButton size={size} label={label ?? translate('common.copy')} icon={icon} onClick={onCopy} />;
  return (
    <Button size={size} variant="secondary" icon={icon} onClick={onCopy}>
      {label ?? translate('common.copy')}
    </Button>
  );
}

export interface TimelineEntry {
  key: string;
  title: ReactNode;
  time?: ReactNode;
  meta?: ReactNode;
  color?: string;
  /** Mark the current/latest step. */
  current?: boolean;
  muted?: boolean;
}

/** Vertical event timeline (order history, tracking page, replay events). */
export function Timeline({ items, className }: { items: TimelineEntry[]; className?: string }) {
  return (
    <ol className={cn('relative flex flex-col', className)}>
      {items.map((it, i) => (
        <li key={it.key} className="relative flex gap-3 pb-4 last:pb-0">
          {i < items.length - 1 && <span aria-hidden className="absolute top-3 left-[5px] h-full w-px bg-slate-200" />}
          <span
            aria-hidden
            className={cn('relative z-[1] mt-1 size-[11px] shrink-0 rounded-full border-2 border-white', it.current && 'ring-2 ring-blue-200')}
            style={{ backgroundColor: it.color ?? (it.muted ? '#cbd5e1' : '#64748b') }}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <p className={cn('text-sm', it.current ? 'font-semibold text-slate-900' : it.muted ? 'text-slate-500' : 'text-slate-800')}>{it.title}</p>
              {it.time && <span className="num text-xs text-slate-500">{it.time}</span>}
            </div>
            {it.meta && <div className="mt-0.5 text-xs text-slate-500">{it.meta}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** File picker with drag & drop (CSV imports). */
export function FileDrop({
  accept,
  file,
  onFile,
  label,
  hint,
  disabled,
}: {
  accept?: string;
  file: File | null;
  onFile: (f: File | null) => void;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const f = e.dataTransfer.files?.[0];
    if (f) onFile(f);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors',
        over ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50',
        disabled && 'opacity-60',
      )}
    >
      <FileUpIcon className="size-6 text-slate-400" aria-hidden />
      {file ? (
        <p className="text-sm font-medium text-slate-800">
          {file.name} <span className="num font-normal text-slate-500">({Math.ceil(file.size / 1024)} KB)</span>
        </p>
      ) : (
        <p className="text-sm text-slate-600">{hint}</p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => inputRef.current?.click()}>
        {label}
      </Button>
    </div>
  );
}

/** Inline notice box. */
export function Notice({
  tone = 'info',
  title,
  children,
  className,
  icon,
  action,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success' | 'neutral';
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  const styles = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    danger: 'border-red-200 bg-red-50 text-red-900',
    success: 'border-green-200 bg-green-50 text-green-900',
    neutral: 'border-slate-200 bg-slate-50 text-slate-800',
  }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', styles, className)}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'text-[13px] opacity-90')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
