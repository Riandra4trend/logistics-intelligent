import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom';
import { CompassIcon, SmartphoneIcon, TriangleAlertIcon } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import { useAuth } from '@/auth/AuthProvider';
import { landingPath } from '@/auth/permissions';
import { translate } from '@/i18n/core';
import { Button } from '@/components/ui/Button';
import { FullPageMessage } from '@/auth/guards';
import { LanguageToggle } from '@/components/layout/TopBar';

export function NotFoundPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  return (
    <FullPageMessage>
      <CompassIcon className="size-8 text-slate-300" aria-hidden />
      <p aria-hidden className="num text-3xl font-semibold text-slate-400">
        404
      </p>
      <h1 className="text-base font-semibold text-slate-900">{t('system.notFoundTitle')}</h1>
      <p className="max-w-md text-sm text-slate-600">{t('system.notFoundBody')}</p>
      <Link to={user ? landingPath(user.role) : '/login'} className="text-sm font-medium text-blue-700 hover:underline">
        {t('system.goHome')}
      </Link>
    </FullPageMessage>
  );
}

/** Driver accounts use the Android app (LG-FR-50..55). */
export function DriverInfoPage() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  return (
    <div className="flex min-h-full flex-col bg-slate-100">
      <div className="flex justify-end p-3">
        <LanguageToggle />
      </div>
      <FullPageMessage>
        <SmartphoneIcon className="size-10 text-slate-400" aria-hidden />
        <h1 className="text-lg font-semibold text-slate-900">{t('driver.title')}</h1>
        <p className="max-w-md text-sm text-slate-600">{t('driver.body')}</p>
        {user && <p className="text-xs text-slate-500">{t('driver.signedInAs', { name: user.name })}</p>}
        <Button variant="secondary" onClick={() => void logout()}>
          {t('shell.logout')}
        </Button>
      </FullPageMessage>
    </div>
  );
}

function ErrorFallback({ error, onReset }: { error: unknown; onReset?: () => void }) {
  const detail = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : null;
  return (
    <FullPageMessage>
      <TriangleAlertIcon className="size-8 text-amber-500" aria-hidden />
      <h1 className="text-base font-semibold text-slate-900">{translate('system.errorTitle')}</h1>
      <p className="max-w-md text-sm text-slate-600">{translate('system.errorBody')}</p>
      {detail && import.meta.env.DEV && <pre className="max-w-xl overflow-auto rounded bg-slate-100 p-2 text-left text-xs text-slate-700">{detail}</pre>}
      <div className="flex gap-2">
        {onReset && (
          <Button variant="secondary" onClick={onReset}>
            {translate('system.tryAgain')}
          </Button>
        )}
        <Button variant="primary" onClick={() => window.location.reload()}>
          {translate('system.reload')}
        </Button>
      </div>
    </FullPageMessage>
  );
}

/** Router `errorElement`: render errors inside a page keep the shell (sidebar/top bar) alive. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return <ErrorFallback error={error} />;
}

/** Last-resort boundary around the whole app (outside the router). */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[app] uncaught render error', error, info.componentStack);
  }

  override render() {
    if (this.state.error) return <ErrorFallback error={this.state.error} onReset={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}
