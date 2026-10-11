import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { useUpdateMe } from '@/api/hooks/auth';
import { isApiRequestError } from '@/api/client';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/form';
import { toast } from '@/components/ui/toast';

/** PATCH /auth/me: name, default language and password change. */
export function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const update = useUpdateMe();
  const [name, setName] = useState('');
  const [locale, setLocaleValue] = useState<'id' | 'en'>('id');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open && user) {
      setName(user.name);
      setLocaleValue(user.locale);
      setCurrent('');
      setNext('');
      setConfirm('');
      setClientErrors({});
      update.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const serverErrors = isApiRequestError(update.error) ? update.error.fieldErrors : {};
  const err = (k: string) => clientErrors[k] ?? serverErrors[k] ?? null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = t('common.required');
    const changingPassword = next.length > 0 || current.length > 0;
    if (changingPassword) {
      if (!current) errors.current_password = t('common.required');
      if (next.length < 8) errors.new_password = t('profile.passwordTooShort');
      if (next !== confirm) errors.confirm = t('profile.passwordMismatch');
    }
    setClientErrors(errors);
    if (Object.keys(errors).length) return;
    update.mutate(
      {
        name: name.trim(),
        locale,
        ...(changingPassword ? { current_password: current, new_password: next } : {}),
      },
      {
        onSuccess: () => {
          toast.success(changingPassword ? t('profile.passwordChanged') : t('profile.saved'));
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('profile.title')}
      dismissible={!update.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={update.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="profile-form" loading={update.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="profile-form" onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('profile.email')}>
            <Input value={user?.email ?? ''} readOnly />
          </Field>
          <Field label={t('profile.role')}>
            <Input value={user ? t(`enum.role.${user.role}`) : ''} readOnly />
          </Field>
        </div>
        <Field label={t('profile.name')} required error={err('name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </Field>
        <Field label={t('profile.locale')} error={err('locale')}>
          <Select
            value={locale}
            onChange={(e) => setLocaleValue(e.target.value as 'id' | 'en')}
            options={[
              { value: 'id', label: t('shell.languageId') },
              { value: 'en', label: t('shell.languageEn') },
            ]}
          />
        </Field>
        <fieldset className="mt-1 flex flex-col gap-3 rounded-md border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-700">{t('profile.changePassword')}</legend>
          <Field label={t('profile.currentPassword')} error={err('current_password')}>
            <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('profile.newPassword')} error={err('new_password')}>
              <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
            </Field>
            <Field label={t('profile.confirmPassword')} error={err('confirm')}>
              <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
            </Field>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
