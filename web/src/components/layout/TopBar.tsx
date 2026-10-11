import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BellIcon, CalendarIcon, ChevronDownIcon, KeyRoundIcon, LogOutIcon, MapPinIcon } from 'lucide-react';
import { useState } from 'react';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useAuth } from '@/auth/AuthProvider';
import { usePermissions } from '@/auth/usePermissions';
import { useWsStatus } from '@/api/WsProvider';
import { useOpenAlertsPreview } from '@/api/hooks/monitor';
import { api } from '@/api/client';
import type { Locale } from '@/i18n/core';
import { Popover, MenuItem } from '@/components/ui/Popover';
import { Segmented } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { ALERT_SEVERITY_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { useNow } from '@/lib/hooks';
import { ProfileDialog } from './ProfileDialog';

function DepotSelector() {
  const { t } = useI18n();
  const { depots, depotId, setDepotId, status, timezone } = useDepot();
  if (status === 'loading') return <div className="h-8 w-44 animate-pulse rounded-md bg-slate-100" />;
  if (depots.length === 0) return <span className="text-xs text-slate-500">{t('shell.noDepots')}</span>;
  return (
    <label className="flex items-center gap-1.5" title={t('common.timezone', { tz: timezone })}>
      <MapPinIcon className="size-4 text-slate-400" aria-hidden />
      <span className="sr-only">{t('shell.depot')}</span>
      <select
        value={depotId ?? ''}
        onChange={(e) => setDepotId(e.target.value)}
        className="select-chevron h-8 max-w-56 appearance-none rounded-md border border-slate-300 bg-white pr-7 pl-2 text-sm font-medium shadow-xs hover:border-slate-400"
      >
        {depots.map((d) => (
          <option key={d.id} value={d.id}>
            {d.code} · {d.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function DatePicker() {
  const { t } = useI18n();
  const { date, setDate, isToday, resetDate } = useDepot();
  return (
    <div className="flex items-center gap-1">
      <label className="flex items-center gap-1.5">
        <CalendarIcon className="size-4 text-slate-400" aria-hidden />
        <span className="sr-only">{t('shell.date')}</span>
        <input
          type="date"
          value={date}
          required
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className={cn(
            'num h-8 rounded-md border bg-white px-2 text-sm shadow-xs',
            isToday ? 'border-slate-300' : 'border-amber-400 bg-amber-50 text-amber-900',
          )}
        />
      </label>
      {!isToday && (
        <button type="button" onClick={resetDate} className="h-8 rounded-md px-2 text-xs font-medium text-blue-700 hover:bg-blue-50">
          {t('common.today')}
        </button>
      )}
    </div>
  );
}

function WsIndicator() {
  const { t } = useI18n();
  const { status, manager } = useWsStatus();
  const now = useNow(5000);
  const f = useFormat();
  const color =
    status === 'open' ? 'bg-green-500' : status === 'connecting' || status === 'reconnecting' ? 'bg-amber-500 animate-pulse' : status === 'closed' ? 'bg-red-500' : 'bg-slate-400';
  const label = t(`enum.connection.${status}`);
  const last = manager.getLastMessageAt();
  const title = [t('shell.ws.label', { status: label }), last ? t('shell.ws.lastMessage', { age: f.age((now - last) / 1000) }) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-600" title={title} role="status" aria-label={title}>
      <span className={cn('size-2 rounded-full', color)} aria-hidden />
      <span className="hidden xl:inline">{label}</span>
    </div>
  );
}

function AlertsBell() {
  const { t } = useI18n();
  const { depotId } = useDepot();
  const { can } = usePermissions();
  const enabled = can('monitoring');
  const { data } = useOpenAlertsPreview(depotId ?? undefined, enabled);
  const f = useFormat();
  if (!enabled) return null;
  const count = data?.total ?? 0;
  return (
    <Popover
      align="right"
      label={t('shell.alerts')}
      panelClassName="w-80 p-0"
      trigger={(p) => (
        <button
          type="button"
          {...p}
          className="relative grid size-8 place-items-center rounded-md text-slate-600 hover:bg-slate-100"
          aria-label={count ? t('shell.alertsOpen', { count }) : t('shell.alertsNone')}
          title={count ? t('shell.alertsOpen', { count }) : t('shell.alertsNone')}
        >
          <BellIcon className="size-4" />
          {count > 0 && (
            <span className="num absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] leading-4 font-semibold text-white">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div>
          <p className="border-b border-slate-100 px-3 py-2 text-xs font-semibold text-slate-700">
            {count ? t('shell.alertsOpen', { count }) : t('shell.alertsNone')}
          </p>
          <ul className="max-h-80 overflow-y-auto">
            {(data?.items ?? []).map((a) => (
              <li key={a.id} className="flex gap-2 border-b border-slate-100 px-3 py-2 last:border-0">
                <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: ALERT_SEVERITY_COLORS[a.severity] }} aria-hidden />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800">{a.title}</p>
                  <p className="line-clamp-2 text-xs text-slate-500">{a.message}</p>
                  <p className="num text-2xs text-slate-500">{f.dateTime(a.created_at)}</p>
                </div>
              </li>
            ))}
          </ul>
          <Link to="/control-tower?panel=alerts" onClick={close} className="block border-t border-slate-100 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-slate-50">
            {t('shell.alertsViewAll')}
          </Link>
        </div>
      )}
    </Popover>
  );
}

export function LanguageToggle({ syncToServer = true }: { syncToServer?: boolean }) {
  const { t, locale, setLocale } = useI18n();
  const qc = useQueryClient();
  const { user } = useAuth();
  const change = (l: Locale) => {
    if (l === locale) return;
    setLocale(l);
    // Server-localized fields (status_label, reasons, service-type names) must be refetched.
    void qc.invalidateQueries();
    if (syncToServer && user) api.patch('/auth/me', { locale: l }).catch(() => undefined);
  };
  return (
    <Segmented<Locale>
      label={t('shell.language')}
      size="sm"
      value={locale}
      onChange={change}
      options={[
        { value: 'id', label: 'ID', title: t('shell.languageId') },
        { value: 'en', label: 'EN', title: t('shell.languageEn') },
      ]}
    />
  );
}

function UserMenu() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  if (!user) return null;
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <>
      <Popover
        align="right"
        label={t('shell.userMenu')}
        trigger={(p) => (
          <button type="button" {...p} className="flex h-8 items-center gap-2 rounded-md pr-1.5 pl-1 hover:bg-slate-100" aria-label={t('shell.userMenu')}>
            <span className="grid size-6 place-items-center rounded-full bg-slate-800 text-2xs font-semibold text-white" aria-hidden>
              {initials}
            </span>
            <span className="hidden max-w-32 truncate text-sm text-slate-700 lg:inline">{user.name}</span>
            <ChevronDownIcon className="size-3.5 text-slate-500" aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <div className="w-60">
            <div className="border-b border-slate-100 px-2 py-2">
              <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
              <p className="truncate text-xs text-slate-500">{user.email}</p>
              <p className="mt-0.5 text-xs text-slate-500">{t(`enum.role.${user.role}`)}</p>
            </div>
            <div className="py-1">
              <MenuItem
                icon={<KeyRoundIcon className="size-4" />}
                onClick={() => {
                  close();
                  setProfileOpen(true);
                }}
              >
                {t('shell.profile')}
              </MenuItem>
              <MenuItem
                icon={<LogOutIcon className="size-4" />}
                onClick={() => {
                  close();
                  void logout();
                }}
              >
                {t('shell.logout')}
              </MenuItem>
            </div>
          </div>
        )}
      </Popover>
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
    </>
  );
}

export function TopBar() {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3">
      <DepotSelector />
      <DatePicker />
      <div className="ml-auto flex items-center gap-1.5">
        <WsIndicator />
        <AlertsBell />
        <LanguageToggle />
        <UserMenu />
      </div>
    </header>
  );
}
