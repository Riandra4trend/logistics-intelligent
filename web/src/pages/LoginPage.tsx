import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { landingPath, safeNextPath } from '@/auth/permissions';
import { errorMessage, isApiRequestError } from '@/api/client';
import { useI18n } from '@/i18n/I18nProvider';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { LanguageToggle } from '@/components/layout/TopBar';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginPage() {
  const { t } = useI18n();
  const { login, status, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const expired = params.get('expired') === '1';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (status === 'authenticated' && user) {
    return <Navigate to={user.role === 'driver' ? '/driver' : (next ?? landingPath(user.role))} replace />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!EMAIL_RE.test(email.trim())) fe.email = t('auth.emailInvalid');
    if (!password) fe.password = t('common.required');
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;
    setPending(true);
    setError(null);
    try {
      const u = await login(email.trim(), password);
      navigate(u.role === 'driver' ? '/driver' : (next ?? landingPath(u.role)), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      if (isApiRequestError(err)) setFieldErrors(err.fieldErrors);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col bg-slate-100">
      <div className="flex justify-end p-3">
        <LanguageToggle syncToServer={false} />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center gap-3">
            <span aria-hidden className="grid size-10 place-items-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              LG
            </span>
            <div>
              <p className="text-base font-semibold text-slate-900">{t('common.appName')}</p>
              <p className="text-xs text-slate-500">{t('common.appTagline')}</p>
            </div>
          </div>
          <form onSubmit={onSubmit} noValidate className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <h1 className="text-lg font-semibold text-slate-900">{t('auth.title')}</h1>
            <p className="mb-4 text-sm text-slate-500">{t('auth.subtitle')}</p>
            {expired && !error && (
              <Notice tone="warning" className="mb-3">
                {t('auth.sessionExpired')}
              </Notice>
            )}
            {error && (
              <Notice tone="danger" className="mb-3">
                {error}
              </Notice>
            )}
            <div className="flex flex-col gap-3">
              <Field label={t('auth.email')} error={fieldErrors.email} required>
                <Input
                  type="email"
                  autoComplete="username"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-10"
                />
              </Field>
              <Field label={t('auth.password')} error={fieldErrors.password} required htmlFor="login-password">
                <div className="relative">
                  <Input
                    id="login-password"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    invalid={!!fieldErrors.password}
                    className="h-10 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    title={showPw ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-slate-100"
                  >
                    {showPw ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                  </button>
                </div>
              </Field>
              <Button type="submit" variant="primary" size="lg" loading={pending} className="mt-1 w-full">
                {pending ? t('auth.submitting') : t('auth.submit')}
              </Button>
            </div>
            {import.meta.env.DEV && <p className="mt-4 text-center text-xs text-slate-500">{t('auth.demoHint')}</p>}
          </form>
        </div>
      </div>
    </div>
  );
}
