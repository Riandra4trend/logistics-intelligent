// Copy / open the customer tracking link (LG-FR-43). The contract does not say whether tracking_url is
// absolute, so it is resolved against this origin before copying.
import { ExternalLinkIcon } from 'lucide-react';
import { CopyButton } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { ExternalButtonLink, ExternalIconLink } from './ButtonLink';
import { absoluteUrl } from './orderUtils';

export function TrackingLinkActions({ url, iconOnly = false }: { url: string; iconOnly?: boolean }) {
  const { t } = useI18n();
  const href = absoluteUrl(url);
  if (iconOnly) {
    return (
      <span className="inline-flex items-center gap-0.5">
        <CopyButton text={href} label={t('orders.tracking.copy')} size="xs" iconOnly />
        <ExternalIconLink href={href} size="xs" label={t('orders.tracking.open')} icon={<ExternalLinkIcon className="size-3.5" aria-hidden />} />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <CopyButton text={href} label={t('orders.tracking.copy')} />
      <ExternalButtonLink href={href} size="sm" icon={<ExternalLinkIcon className="size-3.5" aria-hidden />}>
        {t('orders.tracking.open')}
      </ExternalButtonLink>
    </span>
  );
}
