import { useId, useMemo, useState, type FormEvent } from 'react';
import { useCreateUser, useUpdateUser } from '@/api/hooks/auth';
import { useDrivers } from '@/api/hooks/master';
import type { Role, User } from '@/api/types';
import type { UserCreate, UserUpdate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, Segmented, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useDepotLookup } from '../components/fields';
import { FormSection, InlineError, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { MIN_PASSWORD, ROLES, changedFields, isValidEmail } from '../components/validation';

const KNOWN_FIELDS = ['email', 'name', 'role', 'password', 'depot_ids', 'driver_id', 'locale', 'is_active'];

/** Roles for which an empty depot list means "every depot" (contract §0). */
export const ALL_DEPOT_ROLES: Role[] = ['admin', 'ops_manager'];

interface FormState {
  email: string;
  name: string;
  role: Role;
  password: string;
  depot_ids: string[];
  driver_id: string;
  locale: 'id' | 'en';
  is_active: boolean;
}

function initialState(u: User | null): FormState {
  return {
    email: u?.email ?? '',
    name: u?.name ?? '',
    role: u?.role ?? 'dispatcher',
    password: '',
    depot_ids: [...(u?.depot_ids ?? [])].sort(),
    driver_id: u?.driver_id ?? '',
    locale: u?.locale ?? 'id',
    is_active: u?.is_active ?? true,
  };
}

/** Comparable PATCH fields (password is sent separately, only when typed). */
function baseBody(s: FormState) {
  return {
    email: s.email.trim().toLowerCase(),
    name: s.name.trim(),
    role: s.role,
    depot_ids: [...s.depot_ids].sort(),
    driver_id: s.role === 'driver' ? s.driver_id || null : null,
    locale: s.locale,
    is_active: s.is_active,
  };
}

function validate(s: FormState, creating: boolean): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!s.email.trim()) e.email = 'common.required';
  else if (!isValidEmail(s.email)) e.email = 'master.val.email';
  if (!s.name.trim()) e.name = 'common.required';
  else if (s.name.trim().length > 200) e.name = 'master.val.tooLong200';
  if (creating && !s.password) e.password = 'common.required';
  else if (s.password && s.password.length < MIN_PASSWORD) e.password = 'master.val.passwordShort';
  if (s.role === 'driver' && !s.driver_id) e.driver_id = 'master.users.driverRequired';
  return e;
}

/** Create / edit / view a user account (admin writes, ops_manager reads). */
export function UserDialog({ user, readOnly, currentUserId, onClose }: { user: User | null; readOnly: boolean; currentUserId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const formId = useId();
  const create = useCreateUser();
  const update = useUpdateUser();
  const mutation = user ? update : create;
  const isSelf = !!user && user.id === currentUserId;
  const { depots, byId: depotById, isPending: depotsPending } = useDepotLookup();
  const drivers = useDrivers({});

  const initial = useMemo(() => initialState(user), [user]);
  const [s, setS] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const clientErrors = submitted ? validate(s, !user) : {};
  const err = useErrLookup(clientErrors, mutation.error);

  const patch: UserUpdate = user ? { ...changedFields(baseBody(initial), baseBody(s)), ...(s.password ? { password: s.password } : {}) } : {};
  const dirty = !user || Object.keys(patch).length > 0;
  const allDepotsRole = ALL_DEPOT_ROLES.includes(s.role);

  const driverOptions = useMemo(
    () =>
      (drivers.data ?? []).map((d) => {
        const linkedElsewhere = !!d.user_id && d.user_id !== user?.id;
        const depot = depotById.get(d.depot_id);
        const base = `${d.name}${d.employee_code ? ` (${d.employee_code})` : ''}${depot ? ` · ${depot.code}` : ''}`;
        return { value: d.id, label: linkedElsewhere ? `${base} · ${t('master.users.driverLinked')}` : base, disabled: linkedElsewhere && d.id !== s.driver_id };
      }),
    [drivers.data, depotById, user, s.driver_id, t],
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSubmitted(true);
    if (Object.keys(validate(s, !user)).length > 0) return;
    if (user) {
      if (!dirty) return onClose();
      update.mutate(
        { id: user.id, body: patch },
        {
          onSuccess: (u) => {
            toast.success(t('master.users.saved', { email: u.email }));
            onClose();
          },
        },
      );
    } else {
      const b = baseBody(s);
      const body: UserCreate = { email: b.email, name: b.name, role: b.role, password: s.password, depot_ids: b.depot_ids, locale: b.locale };
      if (b.driver_id) body.driver_id = b.driver_id;
      create.mutate(body, {
        onSuccess: (u) => {
          toast.success(t('master.users.created', { email: u.email }));
          onClose();
        },
      });
    }
  };

  const toggleDepot = (id: string, on: boolean) => set('depot_ids', on ? [...new Set([...s.depot_ids, id])].sort() : s.depot_ids.filter((x) => x !== id));
  const unknownDepotIds = s.depot_ids.filter((id) => !depotById.has(id));

  const title = !user ? t('master.users.createTitle') : readOnly ? t('master.users.viewTitle', { name: user.name }) : t('master.users.editTitle', { name: user.name });

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={!mutation.isPending}
      title={title}
      description={user ? user.email : t('master.users.createHint')}
      footer={
        readOnly ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={mutation.isPending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={!!user && !dirty}>
              {user ? t('common.saveChanges') : t('master.users.create')}
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormSection title={t('master.users.sectionAccount')} disabled={readOnly}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('common.email')} required error={err('email')}>
              <Input type="email" value={s.email} autoComplete="off" spellCheck={false} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field label={t('common.name')} required error={err('name')}>
              <Input value={s.name} maxLength={200} autoComplete="off" onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label={t('master.users.role')} required error={err('role')} hint={isSelf ? t('master.users.selfHint') : undefined}>
              <Select
                value={s.role}
                disabled={isSelf}
                onChange={(e) => set('role', e.target.value as Role)}
                options={ROLES.map((r) => ({ value: r, label: t(`enum.role.${r}`) }))}
              />
            </Field>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-700" aria-hidden>
                {t('master.users.locale')}
              </span>
              <Segmented<'id' | 'en'>
                label={t('master.users.locale')}
                value={s.locale}
                onChange={(v) => set('locale', v)}
                options={[
                  { value: 'id', label: t('master.users.localeId') },
                  { value: 'en', label: t('master.users.localeEn') },
                ]}
                className="self-start"
              />
              <InlineError>{err('locale')}</InlineError>
            </div>
            {!readOnly && (
              <Field
                label={user ? t('master.users.newPassword') : t('master.password')}
                required={!user}
                optionalLabel={user ? t('common.optional') : undefined}
                error={err('password')}
                hint={user ? t('master.users.newPasswordHint') : t('master.passwordHint')}
              >
                <Input type="password" value={s.password} autoComplete="new-password" onChange={(e) => set('password', e.target.value)} />
              </Field>
            )}
            {user && (
              <div className="flex flex-col gap-1 sm:self-center">
                <Switch
                  checked={s.is_active}
                  onChange={(v) => set('is_active', v)}
                  disabled={readOnly || isSelf}
                  label={s.is_active ? t('master.users.activeLabel') : t('master.users.inactiveLabel')}
                />
                <InlineError>{err('is_active')}</InlineError>
              </div>
            )}
          </div>
        </FormSection>

        <FormSection
          title={t('master.users.sectionDepots')}
          description={allDepotsRole ? t('master.users.depotsHintAll') : t('master.users.depotsHintRestricted')}
          disabled={readOnly}
          actions={
            depots.length > 0 ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => set('depot_ids', depots.map((d) => d.id).sort())}>
                  {t('common.selectAll')}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => set('depot_ids', [])} disabled={s.depot_ids.length === 0}>
                  {t('common.clearSelection')}
                </Button>
              </>
            ) : undefined
          }
        >
          {depotsPending ? (
            <p className="text-sm text-slate-500">{t('common.loading')}</p>
          ) : (
            <ul role="group" aria-label={t('master.users.sectionDepots')} className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
              {depots.map((d) => (
                <li key={d.id} className="px-2.5 py-1.5">
                  <Checkbox
                    label={`${d.code} · ${d.name}`}
                    description={d.is_active ? undefined : t('common.inactive')}
                    checked={s.depot_ids.includes(d.id)}
                    onChange={(e) => toggleDepot(d.id, e.target.checked)}
                  />
                </li>
              ))}
              {unknownDepotIds.map((id) => (
                <li key={id} className="px-2.5 py-1.5">
                  <Checkbox label={t('master.users.unknownDepot', { id: id.slice(0, 8) })} checked onChange={(e) => toggleDepot(id, e.target.checked)} />
                </li>
              ))}
              {depots.length === 0 && unknownDepotIds.length === 0 && <li className="px-2.5 py-2 text-sm text-slate-500">{t('master.users.noDepots')}</li>}
            </ul>
          )}
          <p className="num text-xs text-slate-600">
            {s.depot_ids.length === 0
              ? allDepotsRole
                ? t('master.users.depotsAll')
                : t('master.users.depotsNone')
              : t('master.users.depotsCount', { count: s.depot_ids.length })}
          </p>
          {s.depot_ids.length === 0 && !allDepotsRole && s.role !== 'driver' && <Notice tone="warning">{t('master.users.depotsEmptyWarning')}</Notice>}
          <InlineError>{err('depot_ids')}</InlineError>
        </FormSection>

        {s.role === 'driver' && (
          <FormSection title={t('master.users.sectionDriver')} description={t('master.users.sectionDriverHint')} disabled={readOnly}>
            <Field label={t('common.driver')} required error={err('driver_id')}>
              <Select
                value={s.driver_id}
                disabled={drivers.isPending}
                placeholder={drivers.isPending ? t('common.loading') : t('common.select')}
                onChange={(e) => {
                  const id = e.target.value;
                  const d = (drivers.data ?? []).find((x) => x.id === id);
                  setS((prev) => ({
                    ...prev,
                    driver_id: id,
                    depot_ids: prev.depot_ids.length === 0 && d ? [d.depot_id] : prev.depot_ids,
                  }));
                }}
                options={driverOptions}
              />
            </Field>
          </FormSection>
        )}

        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>
    </Dialog>
  );
}
