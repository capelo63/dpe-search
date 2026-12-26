import Link from 'next/link';
import { COPY } from '@/lib/copy';

/** Message « quota du mois épuisé » de l'accueil et de /recherche : date de retour et modifications gratuites toujours possibles. */
export function QuotaEpuise({ limite, renouvellement, testId }: { limite: number; renouvellement: string | null; testId: string }) {
  return (
    <div role="status" data-testid={testId} className="mt-4 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
      <p className="font-bold">{COPY.quota.epuisees(limite, renouvellement)}</p>
      <p className="mt-1">
        {COPY.quota.modificationsPossibles}{' '}
        <Link href="/historique" className="font-bold text-primary underline">
          {COPY.quota.voirMesRecherches}
        </Link>
      </p>
    </div>
  );
}
