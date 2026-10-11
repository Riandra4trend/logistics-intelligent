// SLA-matrix summary for the chosen service type (LG-FR-10/11): cut-off, deadline rule, constraints.
import type { ServiceType } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';

export function ServiceTypeHint({ serviceType }: { serviceType: ServiceType }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const rule = serviceType.deadline_rule;
  const cutoff = serviceType.cutoff_time;

  const deadline = (() => {
    switch (rule.kind) {
      case 'same_day':
        return t('orders.st.sameDay', { cutoff, by: rule.by });
      case 'next_day':
        return t('orders.st.nextDay', { cutoff, by: rule.by });
      case 'within_hours':
        return t('orders.st.withinHours', { cutoff, hours: f.number(rule.hours, 1) });
      case 'customer_window':
        return t('orders.st.customerWindow');
      default:
        return null;
    }
  })();

  const skills = serviceType.required_skills.map((s) => tOr(`enum.skill.${s}`, s)).join(', ');
  const vehicles = serviceType.allowed_vehicle_types.map((v) => t(`enum.vehicleType.${v}`)).join(', ');

  return (
    <ul className="flex flex-col gap-0.5 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
      {deadline && <li>{deadline}</li>}
      {serviceType.hard_deadline && <li>{t('orders.st.hardDeadline')}</li>}
      {serviceType.dynamic_insertion && <li>{t('orders.st.dynamicInsertion')}</li>}
      {skills && <li>{t('orders.st.skills', { skills })}</li>}
      {vehicles && <li>{t('orders.st.vehicles', { types: vehicles })}</li>}
      <li>{t('orders.st.penalty', { amount: f.money(serviceType.lateness_penalty_per_min) })}</li>
    </ul>
  );
}
