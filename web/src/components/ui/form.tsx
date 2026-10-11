import {
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { SearchIcon, XIcon } from 'lucide-react';
import { cn } from './cn';

const controlBase =
  'block w-full rounded-md border bg-white text-sm text-slate-900 shadow-xs placeholder:text-slate-500 transition-colors ' +
  'focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600 ' +
  'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 read-only:bg-slate-50';

function borderFor(invalid?: boolean) {
  return invalid ? 'border-red-500 focus:border-red-600 focus:ring-red-600/25' : 'border-slate-300';
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  invalid?: boolean;
  size?: 'sm' | 'md';
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ invalid, size = 'md', className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(controlBase, borderFor(invalid), size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5', className)}
      {...rest}
    />
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ invalid, className, rows = 3, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(controlBase, borderFor(invalid), 'px-2.5 py-1.5 leading-5', className)}
      {...rest}
    />
  );
});

export interface SelectOption<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  invalid?: boolean;
  size?: 'sm' | 'md';
  options?: SelectOption[];
  /** Adds an empty first option with this label (e.g. "All"). */
  placeholder?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid, size = 'md', className, options, placeholder, children, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        controlBase,
        borderFor(invalid),
        'select-chevron appearance-none pr-7',
        size === 'sm' ? 'h-7 pl-2 text-xs' : 'h-8 pl-2.5',
        className,
      )}
      {...rest}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options?.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
      {children}
    </select>
  );
});

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: ReactNode;
  description?: ReactNode;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, description, className, id, ...rest }, ref) {
  const autoId = useId();
  const cid = id ?? autoId;
  const box = (
    <input
      ref={ref}
      id={cid}
      type="checkbox"
      className={cn('size-4 shrink-0 rounded border-slate-300 accent-blue-700 disabled:opacity-50', className)}
      {...rest}
    />
  );
  if (!label) return box;
  return (
    <div className="flex items-start gap-2">
      <div className="flex h-5 items-center">{box}</div>
      <label htmlFor={cid} className="text-sm leading-5 text-slate-800 select-none">
        {label}
        {description && <span className="block text-xs text-slate-500">{description}</span>}
      </label>
    </div>
  );
});

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  id?: string;
  size?: 'sm' | 'md';
  className?: string;
  'aria-label'?: string;
}

export function Switch({ checked, onChange, label, disabled, id, size = 'md', className, ...aria }: SwitchProps) {
  const autoId = useId();
  const sid = id ?? autoId;
  const track = size === 'sm' ? 'h-4 w-7' : 'h-5 w-9';
  const knob = size === 'sm' ? 'size-3' : 'size-4';
  const shift = size === 'sm' ? 'translate-x-3' : 'translate-x-4';
  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <button
        id={sid}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={aria['aria-label']}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50',
          track,
          checked ? 'bg-blue-700' : 'bg-slate-300',
        )}
      >
        <span className={cn('rounded-full bg-white shadow transition-transform', knob, checked ? shift : 'translate-x-0')} />
      </button>
      {label && (
        <label htmlFor={sid} className="text-sm text-slate-800 select-none">
          {label}
        </label>
      )}
    </div>
  );
}

export interface FieldProps {
  label: ReactNode;
  /** The control. If it is a single element, `id`, `aria-invalid` and `aria-describedby` are injected. */
  children: ReactNode;
  error?: string | null;
  hint?: ReactNode;
  required?: boolean;
  optionalLabel?: string;
  className?: string;
  /** Explicit id when the child is not a single element. */
  htmlFor?: string;
  inline?: boolean;
}

/** Label + control + hint / validation error (from 422 details.fields or client validation). */
export function Field({ label, children, error, hint, required, optionalLabel, className, htmlFor, inline }: FieldProps) {
  const autoId = useId();
  const child = isValidElement(children) ? (children as ReactElement<Record<string, unknown>>) : null;
  const controlId = htmlFor ?? (child?.props.id as string | undefined) ?? autoId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  // Native elements get aria-* only; our controls (Input/Select/Textarea) also take `invalid` for styling.
  const isNative = child ? typeof child.type === 'string' : false;
  const control =
    child && !htmlFor
      ? cloneElement(child, {
          id: controlId,
          'aria-describedby': describedBy,
          ...(error ? { 'aria-invalid': true, ...(isNative ? {} : { invalid: true }) } : {}),
          ...(required ? { 'aria-required': true } : {}),
        })
      : children;
  return (
    <div className={cn(inline ? 'flex items-center gap-3' : 'flex flex-col gap-1', className)}>
      <label htmlFor={controlId} className={cn('text-xs font-medium text-slate-700', inline && 'w-40 shrink-0')}>
        {label}
        {required && (
          <span className="ml-0.5 text-red-600" aria-hidden>
            *
          </span>
        )}
        {optionalLabel && <span className="ml-1 font-normal text-slate-500">({optionalLabel})</span>}
      </label>
      <div className={cn(inline && 'min-w-0 flex-1')}>
        {control}
        {hint && !error && (
          <p id={hintId} className="mt-1 text-xs text-slate-500">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="mt-1 text-xs text-red-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export interface SearchInputProps extends Omit<InputProps, 'onChange' | 'value' | 'type'> {
  value: string;
  onChange: (value: string) => void;
  clearLabel?: string;
}

export function SearchInput({ value, onChange, clearLabel = 'Clear', className, size = 'md', ...rest }: SearchInputProps) {
  return (
    <div className={cn('relative', className)}>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <Input type="search" value={value} size={size} onChange={(e) => onChange(e.target.value)} className="pr-7 pl-7" {...rest} />
      {value && (
        <button
          type="button"
          aria-label={clearLabel}
          title={clearLabel}
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <XIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** Parse an <input type="number"> value: '' → null, invalid → null. */
export function parseNumberInput(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export interface SegmentedOption<V extends string> {
  value: V;
  label: ReactNode;
  title?: string;
}

/** Compact segmented control (radio group semantics). */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  size = 'md',
  label,
  className,
}: {
  value: V;
  onChange: (v: V) => void;
  options: SegmentedOption<V>[];
  size?: 'sm' | 'md';
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-md border border-slate-300 bg-slate-100 p-0.5', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center gap-1 rounded font-medium transition-colors',
              size === 'sm' ? 'h-6 px-2 text-xs' : 'h-7 px-2.5 text-xs',
              active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
