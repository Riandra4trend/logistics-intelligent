import { useId, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import type { Sku } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { substituteError } from './skuForm';

/**
 * Ordered substitute SKU codes (first = preferred). Codes are validated against existing SKUs;
 * reordering uses up / down buttons so it works with the keyboard.
 */
export function SubstitutesEditor({
  value,
  onChange,
  selfCode,
  skus,
  known,
  errorOf,
  disabled,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  selfCode: string;
  skus: Sku[];
  known: ReadonlySet<string>;
  errorOf: (key: string) => string | null;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const listId = useId();
  const inputId = useId();
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const nameOf = (code: string) => skus.find((s) => s.code === code)?.name;

  const add = () => {
    const err = substituteError(draft, value, selfCode, known);
    if (err) {
      setDraftError(t(err));
      return;
    }
    onChange([...value, draft.trim()]);
    setDraft('');
    setDraftError(null);
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 ? (
        <p className="text-xs text-slate-500">{t('net.skus.noSubstitutes')}</p>
      ) : (
        <ol className="divide-y divide-slate-100 rounded-md border border-slate-200">
          {value.map((code, i) => {
            const err = errorOf(`substitutes.${i}`);
            return (
              <li key={`${code}-${i}`} className="flex items-center gap-2 px-2.5 py-1.5">
                <span className="num w-5 text-xs text-slate-500">{i + 1}.</span>
                <span className="min-w-0 flex-1">
                  <span className="text-sm font-medium text-slate-900">{code}</span>
                  {nameOf(code) && <span className="ml-1.5 truncate text-xs text-slate-500">{nameOf(code)}</span>}
                  {err && (
                    <span role="alert" className="block text-xs text-red-700">
                      {err}
                    </span>
                  )}
                </span>
                {!disabled && (
                  <span className="flex items-center gap-0.5">
                    <IconButton
                      size="xs"
                      label={t('net.skus.moveUp', { code })}
                      icon={<ArrowUpIcon className="size-3.5" />}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    />
                    <IconButton
                      size="xs"
                      label={t('net.skus.moveDown', { code })}
                      icon={<ArrowDownIcon className="size-3.5" />}
                      disabled={i === value.length - 1}
                      onClick={() => move(i, 1)}
                    />
                    <IconButton
                      size="xs"
                      label={t('net.skus.removeSubstitute', { code })}
                      icon={<Trash2Icon className="size-3.5" />}
                      onClick={() => onChange(value.filter((_, j) => j !== i))}
                    />
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {!disabled && (
        <div>
          <div className="flex items-center gap-2">
            <label htmlFor={inputId} className="sr-only">
              {t('net.skus.addSubstituteLabel')}
            </label>
            <Input
              id={inputId}
              size="sm"
              className="w-56"
              list={listId}
              value={draft}
              placeholder={t('net.skus.substitutePlaceholder')}
              invalid={!!draftError}
              aria-describedby={draftError ? `${inputId}-err` : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setDraftError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <Button size="sm" variant="secondary" icon={<PlusIcon className="size-3.5" />} onClick={add}>
              {t('common.add')}
            </Button>
          </div>
          {draftError && (
            <p id={`${inputId}-err`} role="alert" className="mt-1 text-xs text-red-700">
              {draftError}
            </p>
          )}
          <datalist id={listId}>
            {skus
              .filter((s) => s.code !== selfCode && !value.includes(s.code))
              .map((s) => (
                <option key={s.id} value={s.code}>
                  {s.name}
                </option>
              ))}
          </datalist>
        </div>
      )}
    </div>
  );
}
