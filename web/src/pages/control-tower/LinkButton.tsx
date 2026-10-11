import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** Router link styled like a small secondary button (navigation, not an action). */
export function LinkButton({ to, icon, children }: { to: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium whitespace-nowrap text-slate-800 shadow-sm transition-colors hover:border-slate-400 hover:bg-slate-50"
    >
      {icon}
      {children}
    </Link>
  );
}
