import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { COPY } from '@/lib/copy';
import { sanitizeNextPath } from '@/lib/safe-redirect';
import { parseConfirmParams } from '@/lib/auth-confirm';
import { PRIVATE_PAGE_ROBOTS } from '@/lib/seo';
import { confirmLogin } from './actions';

export const metadata: Metadata = { title: COPY.meta.login.title, robots: PRIVATE_PAGE_ROBOTS };

// Page de confirmation : le simple chargement ne valide RIEN (le jeton est à usage unique et les
// messageries préchargent les liens). La validation n'a lieu qu'au clic (Server Action confirmLogin).
export const dynamic = 'force-dynamic';

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : null);
  const next = sanitizeNextPath(one('next'));
  const parsed = parseConfirmParams(one('token_hash'), one('type'));
  const failed = one('erreur') === '1';
  const invalid = !failed && !parsed;

  if (failed || invalid) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-sm items-center px-6 py-16">
        <div className="w-full rounded-card border border-border bg-card p-8 shadow-hero" data-testid="confirm-error">
          <h1 className="text-2xl font-extrabold text-ink">{COPY.confirm.expiredTitle}</h1>
          <p className="mt-3 text-sm text-ink-secondary" role="alert">
            {failed ? COPY.confirm.expired : COPY.confirm.invalid}
          </p>
          {/* Les critères de la recherche en attente restent dans `next`. */}
          <div className="mt-6">
            <Button href={`/login?next=${encodeURIComponent(next)}`} className="w-full">
              {COPY.confirm.retry}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-sm items-center px-6 py-16">
      <div className="w-full rounded-card border border-border bg-card p-8 shadow-hero" data-testid="confirm-page">
        <h1 className="text-2xl font-extrabold text-ink">{COPY.confirm.title}</h1>
        <p className="mt-3 text-sm text-ink-secondary">{COPY.confirm.intro}</p>
        <form action={confirmLogin} className="mt-6">
          <input type="hidden" name="token_hash" value={parsed!.tokenHash} />
          <input type="hidden" name="type" value={parsed!.type} />
          <input type="hidden" name="next" value={next} />
          <Button type="submit" className="w-full">
            {COPY.confirm.button}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          <Link href="/" className="inline-flex min-h-[44px] items-center hover:underline">
            Retour à l’accueil
          </Link>
        </p>
      </div>
    </main>
  );
}
