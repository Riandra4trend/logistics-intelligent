// Site contacts: who gets procurement messages (DC PIC: emergency requests; DC manager: escalations;
// store head: stock-count requests; supplier: purchase orders).
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import type { ContactRow } from './siteForm';

type ErrorOf = (key: string) => string | null;

export function ContactsEditor({ value, onChange, errorOf }: { value: ContactRow[]; onChange: (v: ContactRow[]) => void; errorOf: ErrorOf }) {
  const { t } = useI18n();
  const setRow = (i: number, patch: Partial<ContactRow>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && <p className="text-xs text-slate-500">{t('net.sites.noContacts')}</p>}
      {value.map((c, i) => {
        const errors = [errorOf(`contacts.${i}.name`), errorOf(`contacts.${i}.phone`), errorOf(`contacts.${i}.email`)].filter(
          (m): m is string => !!m,
        );
        return (
          <div key={i} className="rounded-md border border-slate-200 p-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.3fr_0.9fr_1fr_1.3fr_auto] sm:items-center">
              <Input
                size="sm"
                value={c.name}
                placeholder={t('net.sites.contactName')}
                aria-label={t('net.sites.contactNameAria', { n: i + 1 })}
                invalid={!!errorOf(`contacts.${i}.name`)}
                maxLength={120}
                onChange={(e) => setRow(i, { name: e.target.value })}
              />
              <Select
                value={c.role}
                aria-label={t('net.sites.contactRoleAria', { n: i + 1 })}
                onChange={(e) => setRow(i, { role: e.target.value as ContactRow['role'] })}
                options={[
                  { value: 'pic', label: t('net.sites.contactRolePic') },
                  { value: 'manager', label: t('net.sites.contactRoleManager') },
                ]}
              />
              <Input
                size="sm"
                type="tel"
                value={c.phone}
                placeholder={t('net.sites.contactPhone')}
                aria-label={t('net.sites.contactPhoneAria', { n: i + 1 })}
                invalid={!!errorOf(`contacts.${i}.phone`)}
                maxLength={30}
                onChange={(e) => setRow(i, { phone: e.target.value })}
              />
              <Input
                size="sm"
                type="email"
                value={c.email}
                placeholder={t('net.sites.contactEmail')}
                aria-label={t('net.sites.contactEmailAria', { n: i + 1 })}
                invalid={!!errorOf(`contacts.${i}.email`)}
                maxLength={255}
                onChange={(e) => setRow(i, { email: e.target.value })}
              />
              <IconButton
                label={t('net.sites.removeContact', { n: i + 1 })}
                icon={<Trash2Icon className="size-3.5" />}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              />
            </div>
            {errors.length > 0 && (
              <p role="alert" className="mt-1 text-xs text-red-700">
                {[...new Set(errors)].join(' ')}
              </p>
            )}
          </div>
        );
      })}
      {value.length < 20 && (
        <div>
          <Button
            size="xs"
            variant="secondary"
            icon={<PlusIcon className="size-3" />}
            onClick={() => onChange([...value, { name: '', role: value.length === 0 ? 'pic' : 'manager', phone: '', email: '' }])}
          >
            {t('net.sites.addContact')}
          </Button>
        </div>
      )}
    </div>
  );
}
