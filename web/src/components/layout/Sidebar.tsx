import { NavLink } from 'react-router-dom';
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from 'lucide-react';
import { NAV } from './nav';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { usePermissions } from '@/auth/usePermissions';
import { useLocalStorageState } from '@/lib/hooks';

export function Sidebar() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const [collapsed, setCollapsed] = useLocalStorageState('lg.sidebar_collapsed', false);

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(i.area)) })).filter((g) => g.items.length > 0);

  return (
    <aside
      className={cn(
        'flex h-full shrink-0 flex-col bg-sidebar text-slate-300 transition-[width] duration-150',
        collapsed ? 'w-14' : 'w-56',
      )}
    >
      <div className={cn('flex h-12 shrink-0 items-center gap-2 border-b border-white/10', collapsed ? 'justify-center px-2' : 'px-3')}>
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-blue-600 text-xs font-bold text-white">
          LG
        </span>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold text-white">{t('common.appName')}</p>
            <p className="truncate text-2xs text-slate-400">{t('common.appTagline')}</p>
          </div>
        )}
      </div>
      <nav aria-label={t('nav.mainLabel')} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto py-2">
        {groups.map((g) => (
          <div key={g.key} className="mb-2">
            {!collapsed ? (
              <p className="px-4 pt-2 pb-1 text-xs font-medium text-slate-400">{t(g.key)}</p>
            ) : (
              <div className="mx-3 my-2 h-px bg-white/10" aria-hidden />
            )}
            <ul className="flex flex-col gap-px px-2">
              {g.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    title={collapsed ? t(item.labelKey) : undefined}
                    className={({ isActive }) =>
                      cn(
                        'flex h-8 items-center gap-2.5 rounded-md text-[13px] transition-colors',
                        collapsed ? 'justify-center px-0' : 'px-2.5',
                        isActive ? 'bg-sidebar-active font-medium text-white' : 'text-slate-300 hover:bg-sidebar-hover hover:text-white',
                      )
                    }
                  >
                    <item.icon className="size-4 shrink-0" aria-hidden />
                    {collapsed ? <span className="sr-only">{t(item.labelKey)}</span> : <span className="truncate">{t(item.labelKey)}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="flex h-10 shrink-0 items-center gap-2 border-t border-white/10 px-4 text-xs text-slate-400 hover:bg-sidebar-hover hover:text-white"
        aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        title={collapsed ? t('nav.expand') : t('nav.collapse')}
      >
        {collapsed ? <PanelLeftOpenIcon className="mx-auto size-4" /> : <PanelLeftCloseIcon className="size-4" />}
        {!collapsed && <span>{t('nav.collapse')}</span>}
      </button>
    </aside>
  );
}
