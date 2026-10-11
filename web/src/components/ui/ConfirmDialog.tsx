import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Button } from './Button';
import { Field, Textarea } from './form';
import { useI18n } from '@/i18n/I18nProvider';

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 'danger' renders a red confirm button (cancel order, discard plan, reject, delete…). */
  tone?: 'danger' | 'primary';
  /** Ask for a reason / note. `required` blocks confirming with an empty value. */
  input?: { label: string; placeholder?: string; required?: boolean; defaultValue?: string };
}

/** Resolves to null when cancelled, otherwise { value } (value = typed reason/note or ''). */
export type ConfirmResult = { value: string } | null;

type ConfirmFn = (opts: ConfirmOptions) => Promise<ConfirmResult>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const resolver = useRef<((r: ConfirmResult) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((o) => {
    resolver.current?.(null);
    setOpts(o);
    setValue(o.input?.defaultValue ?? '');
    setTouched(false);
    return new Promise<ConfirmResult>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (result: ConfirmResult) => {
    resolver.current?.(result);
    resolver.current = null;
    setOpts(null);
  };

  const missing = !!opts?.input?.required && value.trim() === '';

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={!!opts}
        onClose={() => close(null)}
        title={opts?.title ?? ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => close(null)}>
              {opts?.cancelLabel ?? t('common.cancel')}
            </Button>
            <Button
              variant={opts?.tone === 'danger' ? 'danger' : 'primary'}
              onClick={() => {
                setTouched(true);
                if (missing) return;
                close({ value: value.trim() });
              }}
            >
              {opts?.confirmLabel ?? t('common.confirm')}
            </Button>
          </>
        }
      >
        {opts?.message && <div className="text-sm text-slate-700">{opts.message}</div>}
        {opts?.input && (
          <Field
            label={opts.input.label}
            required={opts.input.required}
            error={touched && missing ? t('common.reasonRequired') : null}
            className={opts.message ? 'mt-3' : undefined}
          >
            <Textarea
              autoFocus
              value={value}
              placeholder={opts.input.placeholder}
              onChange={(e) => setValue(e.target.value)}
              rows={3}
            />
          </Field>
        )}
      </Dialog>
    </ConfirmContext.Provider>
  );
}

/** const confirm = useConfirm(); const ok = await confirm({...}); if (!ok) return; */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}
