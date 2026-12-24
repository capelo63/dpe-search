import Link from 'next/link';
import { BRAND_NAME, BRAND_SUBTITLE } from '@/lib/brand';
import { COPY } from '@/lib/copy';
import { CONTACT_HREF } from '@/lib/site-config';
import { SOURCES_NOTICE } from '@/lib/legal';

const LINK = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center hover:text-foreground hover:underline';

/** Pied de page commun (groupe (app)) : comment ça marche, pages légales, contact (mailto si NEXT_PUBLIC_CONTACT_EMAIL est défini). */
export function SiteFooter() {
  const F = COPY.footer;
  return (
    <footer className="mx-auto mt-16 max-w-6xl border-t border-border px-6 pb-10 pt-8 sm:mt-20">
      <p className="text-center text-sm font-bold text-ink">
        {BRAND_NAME} <span className="font-normal text-muted-foreground">— {BRAND_SUBTITLE}</span>
      </p>
      <nav aria-label="Liens du pied de page" className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-sm text-muted-foreground">
        <Link href="/comment-ca-marche" className={LINK}>{F.howItWorks}</Link>
        <Link href="/mentions-legales" className={LINK}>{F.legal}</Link>
        <Link href="/confidentialite" className={LINK}>{F.privacy}</Link>
        <Link href="/cgu" className={LINK}>{F.terms}</Link>
        {CONTACT_HREF.startsWith('mailto:') ? (
          <a href={CONTACT_HREF} className={LINK}>{F.contact}</a>
        ) : (
          <Link href={CONTACT_HREF} className={LINK}>{F.contact}</Link>
        )}
      </nav>
      <p data-testid="sources-notice" className="mx-auto mt-3 max-w-2xl text-center text-xs text-muted-foreground">{SOURCES_NOTICE}</p>
    </footer>
  );
}
