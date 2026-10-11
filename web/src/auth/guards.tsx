import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LoaderCircleIcon, ServerCrashIcon, ShieldAlertIcon } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { canRead, canWrite, landingPath, type Area } from './permissions';
import { useI18n } from '@/i18n/I18nProvider';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router-dom';
import { EMPTY } from '@/lib/format';

export function FullPageMessage({ children }: { children: ReactNode }) {
  return <div className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center">{children}</div>;
}

/** Authenticated area: redirects anonymous users to /login?next=…; drivers to /driver. */
export function RequireAuth({ children, allowDriver = false }: { children: ReactNode; allowDriver?: boolean }) {
  const { status, user, retry } = useAuth();
  const { t } = useI18n();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <FullPageMessage>
        <LoaderCircleIcon className="size-6 animate-spin text-slate-400" aria-hidden />
        <p className="text-sm text-slate-500">{t('auth.restoring')}</p>
      </FullPageMessage>
    );
  }
  if (status === 'unreachable') {
    return (
      <FullPageMessage>
        <ServerCrashIcon className="size-8 text-slate-400" aria-hidden />
        <p className="text-sm font-medium text-slate-800">{t('errors.serverUnreachable')}</p>
        <Button variant="primary" onClick={retry}>
          {t('system.tryAgain')}
        </Button>
      </FullPageMessage>
    );
  }
  if (status !== 'authenticated' || !user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (user.role === 'driver' && !allowDriver) return <Navigate to="/driver" replace />;
  return <>{children}</>;
}

/** Route guard by capability area (hides pages a role cannot use). */
export function RequireArea({ area, write = false, children }: { area: Area; write?: boolean; children: ReactNode }) {
  const { user } = useAuth();
  const allowed = write ? canWrite(user?.role, area) : canRead(user?.role, area);
  if (!allowed) return <Forbidden />;
  return <>{children}</>;
}

export function Forbidden() {
  const { user } = useAuth();
  const { t } = useI18n();
  return (
    <FullPageMessage>
      <ShieldAlertIcon className="size-8 text-amber-500" aria-hidden />
      <h1 className="text-base font-semibold text-slate-900">{t('system.forbiddenTitle')}</h1>
      <p className="max-w-md text-sm text-slate-600">
        {t('system.forbiddenBody', { role: user ? t(`enum.role.${user.role}`) : EMPTY })}
      </p>
      <Link to={landingPath(user?.role)} className="text-sm font-medium text-blue-700 hover:underline">
        {t('system.goHome')}
      </Link>
    </FullPageMessage>
  );
}

/** "/" → role landing page. */
export function RoleLanding() {
  const { user } = useAuth();
  return <Navigate to={landingPath(user?.role)} replace />;
}
