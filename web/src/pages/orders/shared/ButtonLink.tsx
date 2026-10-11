// Navigation styled like <Button>. Navigation must stay a real link (middle-click, open in new tab),
// and a <button> inside an <a> is invalid HTML, so these replicate the Button look on <Link>/<a>.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/components/ui/cn';

type Variant = 'primary' | 'secondary' | 'ghost';
type Size = 'sm' | 'md';

const base =
  'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2';

const variants: Record<Variant, string> = {
  primary: 'bg-blue-700 text-white shadow-sm hover:bg-blue-800 active:bg-blue-900',
  secondary: 'border border-slate-300 bg-white text-slate-800 shadow-sm hover:border-slate-400 hover:bg-slate-50 active:bg-slate-100',
  ghost: 'text-slate-700 hover:bg-slate-100 active:bg-slate-200',
};

const sizes: Record<Size, string> = {
  sm: 'h-7 gap-1.5 rounded-md px-2.5 text-xs',
  md: 'h-8 gap-1.5 rounded-md px-3 text-sm',
};

interface CommonProps {
  children: ReactNode;
  icon?: ReactNode;
  variant?: Variant;
  size?: Size;
  className?: string;
  title?: string;
}

export function ButtonLink({ to, children, icon, variant = 'secondary', size = 'md', className, title }: CommonProps & { to: string }) {
  return (
    <Link to={to} title={title} className={cn(base, sizes[size], variants[variant], className)}>
      {icon}
      {children}
    </Link>
  );
}

/** External page in a new tab (e.g. the public tracking page). */
export function ExternalButtonLink({ href, children, icon, variant = 'secondary', size = 'md', className, title }: CommonProps & { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={cn(base, sizes[size], variants[variant], className)}>
      {icon}
      {children}
    </a>
  );
}

const iconSizes: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'size-6 rounded',
  sm: 'size-7 rounded-md',
  md: 'size-8 rounded-md',
};

/** Icon-only link to an external page in a new tab (same look as <IconButton variant="ghost">). */
export function ExternalIconLink({ href, label, icon, size = 'sm' }: { href: string; label: string; icon: ReactNode; size?: 'xs' | 'sm' | 'md' }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      className={cn(base, iconSizes[size], 'text-slate-700 hover:bg-slate-100 active:bg-slate-200')}
    >
      {icon}
    </a>
  );
}
