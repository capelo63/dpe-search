import { cn } from '@/lib/utils';
import { toTitleCase } from '@/lib/format-address';
import { probabilityLevel, PROBABILITY_LABELS, PROBABILITY_STYLES } from '@/lib/probability';
import type { ScoredCandidate } from '@/lib/scoring';
import { Button } from './Button';

/**
 * Carte d'adresse candidate (remplace l'ancien tableau, brief refonte UI) :
 * adresse en title-case, pastille de probabilité, 3 faits BDNB (masqués si
 * inconnus plutôt que d'afficher "null"), actions "Voir sur la carte" /
 * "Garder" / "Écarter". La première carte de la liste (meilleur classement)
 * porte une bordure accent — piloté par le parent via `isTop`. Une carte
 * écartée reste affichable (cf. ShortlistView, bascule "Voir les écartés")
 * mais s'affiche en retrait (opacité réduite) pour rester lisible comme
 * "mise de côté" plutôt que comme un résultat à part entière.
 */
export function ResultCard({
  candidate,
  rank,
  isTop,
  kept,
  discarded,
  onLocate,
  onToggleKept,
  onToggleDiscarded,
}: {
  candidate: ScoredCandidate;
  rank: number;
  isTop: boolean;
  kept: boolean;
  discarded: boolean;
  onLocate: () => void;
  onToggleKept: () => void;
  onToggleDiscarded: () => void;
}) {
  const level = probabilityLevel(candidate.score, candidate.total);
  const style = PROBABILITY_STYLES[level];

  const facts = [
    candidate.bdnbAnneeConstruction != null
      ? { label: 'Construit en', value: String(candidate.bdnbAnneeConstruction) }
      : null,
    candidate.bdnbNbNiveau != null ? { label: 'Étages', value: String(candidate.bdnbNbNiveau) } : null,
    candidate.bdnbNbLots != null ? { label: 'Logements', value: String(candidate.bdnbNbLots) } : null,
  ].filter((f): f is { label: string; value: string } => f !== null);

  return (
    <div
      className={cn(
        'rounded-card border bg-card p-5',
        isTop && !discarded ? 'border-2 border-primary' : 'border border-border',
        discarded && 'opacity-60'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-extrabold text-ink">
            {rank}. {toTitleCase(candidate.adresse)}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">{candidate.codePostal} Marseille</p>
        </div>
        <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-bold', style.badgeBg, style.badgeText)}>
          {PROBABILITY_LABELS[level]}
        </span>
      </div>

      {facts.length > 0 && (
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-4 text-center">
          {facts.map((f) => (
            <div key={f.label}>
              <p className="font-extrabold text-ink">{f.value}</p>
              <p className="text-xs text-muted-foreground">{f.label}</p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-3">
        <Button variant="secondary" type="button" onClick={onLocate} className="flex-1">
          Voir sur la carte
        </Button>
        <Button
          variant={kept ? 'primary' : 'secondary'}
          type="button"
          onClick={onToggleKept}
          className="flex-1"
        >
          {kept ? 'Gardée' : 'Garder'}
        </Button>
        <Button
          variant={discarded ? 'muted' : 'secondary'}
          type="button"
          onClick={onToggleDiscarded}
          className="flex-1"
        >
          {discarded ? 'Écartée' : 'Écarter'}
        </Button>
      </div>
    </div>
  );
}
