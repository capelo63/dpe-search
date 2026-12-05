import Link from 'next/link';
import { cn } from '@/lib/utils';
import { BRAND_LOGO_PARTS } from '@/lib/brand';

/**
 * Logo texte partagé (header global, en-tête du parcours /recherche) :
 * « where is » et « ? » en encre, « bien » en accent, poids 800. Le nom est
 * en anglais dans une page française : lang="en". Pas de retour à la ligne
 * (whitespace-nowrap). Un seul endroit à changer (lib/brand.ts) pour un
 * futur rebrand.
 */
export function Logo({ className, href }: { className?: string; href?: string }) {
  const classes = cn('whitespace-nowrap font-extrabold text-ink', className);
  const content = (
    <>
      {BRAND_LOGO_PARTS.before}
      <span className="text-primary">{BRAND_LOGO_PARTS.accent}</span>
      {BRAND_LOGO_PARTS.after}
    </>
  );

  if (href) {
    return (
      <Link href={href} lang="en" className={classes}>
        {content}
      </Link>
    );
  }

  return (
    <span lang="en" className={classes}>
      {content}
    </span>
  );
}
