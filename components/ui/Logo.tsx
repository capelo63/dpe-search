import Link from 'next/link';
import { cn } from '@/lib/utils';
import { BRAND_NAME, BRAND_ACCENT_SUFFIX } from '@/lib/brand';

/**
 * Logo texte partagé (header global, en-tête du parcours /recherche) : nom
 * de marque en 800, suffixe + "?" en accent. Un seul endroit à changer
 * (lib/brand.ts) pour un futur rebrand.
 */
export function Logo({ className, href }: { className?: string; href?: string }) {
  const splitIndex = BRAND_NAME.length - BRAND_ACCENT_SUFFIX.length;
  const prefix = BRAND_NAME.slice(0, splitIndex);
  const accentSuffix = BRAND_NAME.slice(splitIndex);

  const content = (
    <>
      {prefix}
      <span className="text-primary">{accentSuffix}</span>
      <span className="text-primary">?</span>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={cn('font-extrabold text-ink', className)}>
        {content}
      </Link>
    );
  }

  return <span className={cn('font-extrabold text-ink', className)}>{content}</span>;
}
