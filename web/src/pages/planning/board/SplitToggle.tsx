// Board-only / board + map preview switch, remembered per browser (shared by the plan and live tabs).
import { Columns3Icon, MapIcon } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import { useLocalStorageState } from '@/lib/hooks';
import { Segmented } from '@/components/ui/form';

const SPLIT_KEY = 'lg.planning.splitView';

export function useSplitView(): [boolean, (v: boolean) => void] {
  const [value, setValue] = useLocalStorageState<boolean>(SPLIT_KEY, false);
  return [value === true, setValue];
}

export function SplitToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Segmented<'board' | 'split'>
      size="sm"
      label={t('plan.view.label')}
      value={value ? 'split' : 'board'}
      onChange={(v) => onChange(v === 'split')}
      options={[
        {
          value: 'board',
          title: t('plan.view.boardHint'),
          label: (
            <>
              <Columns3Icon className="size-3.5" aria-hidden />
              {t('plan.view.board')}
            </>
          ),
        },
        {
          value: 'split',
          title: t('plan.view.splitHint'),
          label: (
            <>
              <MapIcon className="size-3.5" aria-hidden />
              {t('plan.view.split')}
            </>
          ),
        },
      ]}
    />
  );
}
