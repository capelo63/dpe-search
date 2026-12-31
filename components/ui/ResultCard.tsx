import { cn } from '@/lib/utils';
import { toTitleCase, streetOnly, hasStreetNumber } from '@/lib/format-address';
import { PROBABILITY_LABELS, PROBABILITY_STYLES } from '@/lib/probability';
import { fmt, formatDate, type Criterion } from '@/lib/scoring';
import type { CandidateGroup } from '@/lib/group';
import { COPY } from '@/lib/copy';
import { hasMapPosition } from '@/lib/geo-france';
import { anneeAffichee } from '@/lib/annee-affichee';
import { Button } from './Button';

/**
 * Carte d'adresse candidate : adresse en title-case, niveau de confiance, 3
 * faits sur le bâtiment (masqués si inconnus plutôt que d'afficher "null"),
 * critères confirmés / contredits / non vérifiés, et — quand plusieurs DPE
 * décrivent le même logement — la liste « N diagnostics ». Actions "Voir sur
 * la carte" / "Garder" / "Écarter". La première carte (meilleur classement)
 * porte une bordure accent (`isTop`). Une carte écartée reste affichable mais
 * en retrait (opacité réduite).
 */
export function ResultCard({
  group,
  rank,
  isTop,
  consoSaisie,
  gesSaisie,
  energieSaisie = null,
  kept,
  discarded,
  onLocate,
  onToggleKept,
  onToggleDiscarded,
  buildingState = 'loaded',
  buildingReused = false,
  onViewBuilding,
  commune = null,
  isHouse = false,
  surfaceOnlyOthers = null,
  possiblesHref = null,
  lectureSeule = false,
}: {
  group: CandidateGroup;
  rank: number;
  isTop: boolean;
  /** Valeurs saisies : la ligne « dans le DPE » n'affiche que celles qui diffèrent. */
  consoSaisie: number | null;
  gesSaisie: number | null;
  /** Énergie finale saisie (kWh/an) : si elle est saisie, la valeur du DPE est montrée quand elle diffère. */
  energieSaisie?: number | null;
  kept: boolean;
  discarded: boolean;
  onLocate: () => void;
  onToggleKept: () => void;
  onToggleDiscarded: () => void;
  /** Données du bâtiment : `idle` = pas encore demandées (bouton), `loading`, `error`, `ratelimited`, `nonumber`, `loaded`. */
  buildingState?: 'idle' | 'loading' | 'error' | 'ratelimited' | 'nonumber' | 'absent' | 'loaded';
  /** Données du bâtiment reprises d'une recherche précédente de l'utilisateur (aucune requête n'a été faite pour cette recherche). */
  buildingReused?: boolean;
  onViewBuilding?: () => void;
  /** Commune de l'adresse, d'après la table des codes postaux (jamais « Marseille » en dur) ; absente : le code postal seul. */
  commune?: string | null;
  /** Recherche d'une maison : ni étages ni logements d'immeuble à montrer. */
  isHouse?: boolean;
  /** Carte « Très probable » confirmée sur la surface seule : nombre d'autres adresses aux mêmes conso/GES et surface < 8 % (0 = aucune). `null` : pas concernée. */
  surfaceOnlyOthers?: number | null;
  /** Ancre de la liste des « Possible » (absente s'il n'y en a pas). */
  possiblesHref?: string | null;
  /** Visiteur sans compte : ni « Garder » ni « Écarter » (rien à enregistrer). */
  lectureSeule?: boolean;
}) {
  const candidate = group.primary;
  const located = hasMapPosition(candidate);
  const style = PROBABILITY_STYLES[candidate.level];
  const noNumber = !hasStreetNumber(candidate.adresse);

  const annee = anneeAffichee(candidate);
  const facts = [
    annee ? { label: annee.kind === 'annee' ? 'Construit en' : 'Période', value: annee.value } : null,
    !isHouse && candidate.bdnbNbNiveau != null ? { label: 'Étages', value: String(candidate.bdnbNbNiveau) } : null,
    !isHouse && candidate.bdnbNbLots != null ? { label: 'Logements', value: String(candidate.bdnbNbLots) } : null,
  ].filter((f): f is { label: string; value: string } => f !== null);

  return (
    <div
      data-testid="result-card"
      className={cn(
        'rounded-card border bg-card p-5',
        isTop && !discarded ? 'border-2 border-primary' : 'border border-border',
        discarded && 'opacity-60'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-extrabold text-ink">
            {rank}. {toTitleCase(streetOnly(candidate.adresse))}
            {noNumber ? ` ${COPY.results.noNumberSuffix}` : ''}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">{commune ? `${candidate.codePostal} ${commune}` : candidate.codePostal}</p>
        </div>
        <span
          data-testid="confidence-badge"
          className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-bold', style.badgeBg, style.badgeText)}
        >
          {PROBABILITY_LABELS[candidate.level]}
        </span>
      </div>

      {candidate.ademePortee === 'immeuble' && (
        <div data-testid="immeuble-notice" className="mt-3 text-sm text-muted-foreground">
          <span data-testid="immeuble-badge" className="mr-2 inline-block rounded-full bg-highlight px-2.5 py-0.5 text-xs font-bold text-ink">
            {COPY.results.immeubleBadge}
          </span>
          {COPY.results.immeubleHelp}
        </div>
      )}

      {candidate.consoRecalculee && candidate.consoEp != null && consoSaisie != null && (
        <p data-testid="conso-recalculee" className="mt-3 text-sm text-muted-foreground">
          {COPY.results.consoRecalculee(fmt(candidate.consoEp), fmt(consoSaisie))}
        </p>
      )}

      {noNumber && (
        <p data-testid="no-number-help" className="mt-3 text-sm text-muted-foreground">
          {COPY.results.noNumberHelp}
        </p>
      )}

      {facts.length > 0 && (
        <div data-testid="building-facts" className="mt-4 flex flex-wrap gap-x-8 gap-y-3 border-t border-border pt-4 text-left">
          {facts.map((f) => (
            <div key={f.label}>
              <p className="font-extrabold text-ink">{f.value}</p>
              <p className="text-xs text-muted-foreground">{f.label}</p>
            </div>
          ))}
          {buildingReused && <p data-testid="building-reused" className="basis-full text-xs text-muted-foreground">{COPY.results.buildingReused}</p>}
        </div>
      )}

      {onViewBuilding && (
        <div data-testid="building-action" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          {(buildingState === 'idle' || buildingState === 'loading' || buildingState === 'error' || buildingState === 'ratelimited') && (
            <Button variant="secondary" type="button" data-testid="view-building" onClick={onViewBuilding} disabled={buildingState === 'loading'}>
              {buildingState === 'loading' ? COPY.results.viewBuildingLoading : COPY.results.viewBuilding}
            </Button>
          )}
          {buildingState === 'error' && <span data-testid="building-error" className="font-bold text-destructive">{COPY.results.buildingError}</span>}
          {buildingState === 'ratelimited' && <span data-testid="building-ratelimited" className="font-bold text-destructive">{COPY.results.buildingRateLimited}</span>}
          {buildingState === 'nonumber' && <span data-testid="building-nonumber" className="text-muted-foreground">{COPY.results.buildingNoNumber}</span>}
          {(buildingState === 'absent' || (buildingState === 'loaded' && candidate.bdnbEnrichedAt != null && candidate.bdnbAnneeConstruction == null && candidate.bdnbNbNiveau == null && candidate.bdnbNbLots == null)) && (
            <span data-testid="building-absent" className="text-muted-foreground">{COPY.results.buildingAbsent}{buildingReused ? ` ${COPY.results.buildingReused}.` : ''}</span>
          )}
        </div>
      )}

      <div className="mt-4 space-y-1.5 border-t border-border pt-4 text-sm">
        {candidate.etage && !['confirmed', 'unverified'].includes(candidate.etage.status) && (
          <p
            data-testid="etage-indicator"
            data-status={candidate.etage.status}
            className="text-muted-foreground"
          >
            {candidate.etage.label}
          </p>
        )}
        <CriteriaRow title={COPY.results.confirmed} mark="✓" items={candidate.confirmed} className="text-ink" />
        {surfaceOnlyOthers != null && (
          <div data-testid="surface-only" className="text-ink">
            <p className="font-bold">{COPY.results.surfaceOnly}</p>
            {surfaceOnlyOthers >= 1 && (
              <p data-testid="surface-only-others" className="font-normal text-muted-foreground">
                {COPY.results.surfaceOnlyOthers(surfaceOnlyOthers)}
                {possiblesHref && (
                  <>
                    {' · '}
                    <a href={possiblesHref} className="font-bold text-primary hover:underline">
                      {COPY.results.surfaceOnlyOthersLink}
                    </a>
                  </>
                )}
              </p>
            )}
          </div>
        )}
        <CriteriaRow
          title={COPY.results.contradicted}
          mark="✗"
          items={candidate.contradicted}
          className="font-bold text-destructive"
          stacked
        />
        <CriteriaRow
          title={COPY.results.unverified}
          mark="?"
          items={candidate.unverified}
          className="text-muted-foreground"
        />
      </div>

      <div className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">
        {group.members.length > 1 && (
          <p className="mb-1 font-bold text-ink">{COPY.results.diagnostics(group.members.length)}</p>
        )}
        <ul className="space-y-0.5">
          {group.members.map((m) => (
            <li key={m.id}>
              DPE {m.ademeNumero ?? '–'}
              {m.dateEtablissementDpe ? ` · établi le ${formatDate(m.dateEtablissementDpe)}` : ''}
              {m.surfaceHabitable != null ? ` · ${String(m.surfaceHabitable).replace('.', ',')} m²` : ''}
              {(() => {
                const differs = (v: number | null, saisie: number | null) =>
                  v != null && saisie != null && Math.abs(v - saisie) > 1e-9;
                const conso = differs(m.consoEp, consoSaisie) ? String(m.consoEp).replace('.', ',') : null;
                const ges = differs(m.emissionGes, gesSaisie) ? String(m.emissionGes).replace('.', ',') : null;
                const energie = differs(m.consoEfAdeme ?? null, energieSaisie) ? String(m.consoEfAdeme).replace('.', ',') : null;
                return conso || ges || energie ? (
                  <span data-testid="dpe-values">
                    {' · '}
                    {COPY.results.inDpe(conso, ges, energie)}
                  </span>
                ) : null;
              })()}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-4 flex flex-wrap gap-3">
        {located ? (
          <Button variant="secondary" type="button" onClick={onLocate} className="flex-1">
            Voir sur la carte
          </Button>
        ) : (
          <div className="flex flex-1 flex-col gap-1">
            <Button variant="secondary" type="button" disabled data-testid="locate-disabled" className="w-full">
              Voir sur la carte
            </Button>
            <p data-testid="no-position" className="text-xs italic text-muted-foreground">{COPY.results.noMapPosition}</p>
          </div>
        )}
        {!lectureSeule && (
          <>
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
          </>
        )}
      </div>
    </div>
  );
}

function CriteriaRow({
  title,
  mark,
  items,
  className,
  stacked,
}: {
  title: string;
  mark: string;
  items: Criterion[];
  className?: string;
  /** Un critère par ligne (utilisé pour les critères contredits, à ne pas manquer). */
  stacked?: boolean;
}) {
  if (items.length === 0) return null;
  if (stacked) {
    return (
      <div className={className}>
        <p>
          {mark} {title} :
        </p>
        <ul className="ml-4 list-disc font-normal">
          {items.map((c) => (
            <li key={c.key}>{c.label}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <p className={className}>
      <span className="font-bold">
        {mark} {title} :
      </span>{' '}
      {items.map((c, i) => (
        <span key={c.key}>
          {i > 0 && ' · '}
          {c.key === 'surface' && c.near ? (
            <span data-testid="surface-near-help" title={COPY.results.surfaceNearHelp} tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">
              {c.label}
              <span className="sr-only"> — {COPY.results.surfaceNearHelp}</span>
            </span>
          ) : (
            c.label
          )}
        </span>
      ))}
    </p>
  );
}
