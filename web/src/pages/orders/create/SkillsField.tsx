// Required driver skills (LG-FR-03/11). Skills of the service type are added by the server
// ("service type skills ∪ explicit"), so they are shown checked and locked.
import { Badge } from '@/components/ui/Badge';
import { Checkbox } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { KNOWN_SKILLS } from './formModel';

export function SkillsField({
  value,
  onChange,
  impliedSkills,
}: {
  value: string[];
  onChange: (skills: string[]) => void;
  impliedSkills: readonly string[];
}) {
  const { t, tOr } = useI18n();
  const otherImplied = impliedSkills.filter((s) => !(KNOWN_SKILLS as readonly string[]).includes(s));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="sr-only">{t('orders.create.sectionSkills')}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {KNOWN_SKILLS.map((skill) => {
          const implied = impliedSkills.includes(skill);
          return (
            <Checkbox
              key={skill}
              label={t(`enum.skill.${skill}`)}
              description={implied ? t('orders.create.skillFromService') : undefined}
              checked={implied || value.includes(skill)}
              disabled={implied}
              onChange={(e) => onChange(e.target.checked ? [...value, skill] : value.filter((s) => s !== skill))}
            />
          );
        })}
      </div>
      {otherImplied.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
          {t('orders.create.skillFromService')}:
          {otherImplied.map((s) => (
            <Badge key={s}>{tOr(`enum.skill.${s}`, s)}</Badge>
          ))}
        </p>
      )}
    </fieldset>
  );
}
