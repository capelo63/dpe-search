'use client';

import { isReusedFromPrevious } from '@/lib/building-reuse';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { aucunEnregistrementEnCours, suivreEnregistrement } from '@/lib/statuts-en-cours';
import { ElargirRecherche } from './ElargirRecherche';
import type { Candidate, CandidateStatus, SearchQuery } from '@/types/dpe';
import { fmt, scoreCandidate, surfaceTarget, type ScoredCandidate } from '@/lib/scoring';
import { planEnrichment, pendingBdnbCriteria, type BdnbCriterion } from '@/lib/enrich-plan';
import { candidateFromRow, type CandidateRow } from '@/lib/db';
import { applyUniquenessRule, groupCandidates, groupKey, rankGroups, type CandidateGroup } from '@/lib/group';
import { FiltresDynamiques, type Filters, type FilterBounds } from './FiltresDynamiques';
import { CarteCandidats } from './CarteCandidats';
import { CarteLegende } from './CarteLegende';
import { ResultCard } from './ui/ResultCard';
import { EmptyState } from './ui/EmptyState';
import { Button } from './ui/Button';
import { confirmedOnSurfaceOnly, othersWithSameConsoGesAndNearSurface, confirmationAdvice } from '@/lib/surface-seule';
import { wholeBigCity } from '@/lib/arrondissements';
import { estOutreMer, zoneOutreMer } from '@/lib/outre-mer';
import { hasMapPosition } from '@/lib/geo-france';
import { COPY, dominantDistrict, noMatchSubtitle, resultsSubtitle } from '@/lib/copy';

function boundsOf(candidates: Candidate[]): FilterBounds {
  const niveaux = candidates.map((c) => c.bdnbNbNiveau).filter((v): v is number => v != null);
  const annees = candidates.map((c) => c.bdnbAnneeConstruction).filter((v): v is number => v != null);
  const lots = candidates.map((c) => c.bdnbNbLots).filter((v): v is number => v != null);
  // Bornes suggérées par le brief (1-6 / 1850-2020 / 1-50), étendues si un
  // candidat réel les dépasse — sinon un candidat pourrait être masqué dès
  // l'état initial du filtre par un plafond de slider trop bas.
  return {
    nbNiveau: { min: 1, max: Math.max(6, ...niveaux) },
    annee: { min: 1850, max: Math.max(2020, ...annees) },
    nbLots: { min: 1, max: Math.max(50, ...lots) },
  };
}

type EnrichState = 'idle' | 'loading' | 'error' | 'ratelimited' | 'trop_rapide' | 'plafond' | 'epuise' | 'done';

/** Refus de /enrich pour une limite : code, secondes à attendre, date de renouvellement (champs fournis par le serveur). */
type EnrichRefus = { refus: { code: string; reessayerDans: number | null; renouvellement: string | null; affinagesRestants: number | null } };
type EnrichResponse = { updated: CandidateRow[]; requests: number; found: number; absent: number; failed: number; rateLimited: boolean; noNumber: boolean; plafondGlobal?: boolean; renouvellement?: string; affinagesRestants?: number };

/** Ancre de la première carte « Possible » (lien « Voir les « Possible » » des cartes confirmées sur la surface seule). */
const POSSIBLES_ID = 'liste-possibles';

export function ShortlistView({
  query,
  candidates: initialCandidates,
  chips,
  totalAddresses = null,
  degradedEnergie = false,
  degradedNiveaux = false,
  degradedPortee = false,
  truncatedTotal = null,
  communes = {},
  communeCenter = null,
  recherchesRestantes = null,
  affinagesRestantsInit = null,
  affinagesLimite = 3,
  finBase = null,
  elargie = false,
  visiteur,
}: {
  query: SearchQuery;
  candidates: Candidate[];
  /** Pastilles de récap de la recherche, affichées sous le titre. */
  chips: React.ReactNode;
  /** Adresses trouvées avant la limite des 100 meilleures (`null` : limite non atteinte). */
  totalAddresses?: number | null;
  /** L'énergie finale n'a pas pu être enregistrée (colonne facultative absente de la base) : critère non vérifié. */
  degradedEnergie?: boolean;
  /** Le nombre de niveaux n'a pas pu être enregistré (colonne facultative absente de la base). */
  degradedNiveaux?: boolean;
  /** La portée du DPE (immeuble / logement) n'a pas pu être enregistrée (colonne facultative absente). */
  degradedPortee?: boolean;
  /** Nombre de DPE que l'ADEME annonce quand la liste lue a été tronquée (plafond de lignes) ; `null` : liste complète. */
  truncatedTotal?: number | null;
  /** Commune de chaque candidat (id → libellé), calculée côté serveur d'après la table des codes postaux. */
  communes?: Record<string, string>;
  /** Centre de la commune [lng, lat], calculé côté serveur : seulement quand aucun candidat n'est localisable. */
  communeCenter?: [number, number] | null;
  /** Recherches gratuites restantes ce mois-ci (`null` : compteur illisible, rien n'est affiché). */
  recherchesRestantes?: number | null;
  /** Affinages restants sur cette recherche (`null` : inconnu, le serveur applique la limite de toute façon). */
  affinagesRestantsInit?: number | null;
  /** Affinages permis par recherche (valeur serveur, transmise par la page) : sert aux textes. */
  affinagesLimite?: number;
  /** Date (JJ/MM/AAAA) à laquelle la base des DPE s'arrête, pour le message sans résultat ; `null` : inconnue. */
  finBase?: string | null;
  /** Recherche issue de « Chercher dans tous les types ». */
  elargie?: boolean;
  /** Vue d'un visiteur sans compte : lecture seule (ni statut, ni BDNB, ni nouvel enregistrement). */
  visiteur?: { onModifier: () => void };
}) {
  const lectureSeule = visiteur != null;
  // « Modifier la recherche » garde l'origine « élargi depuis maison » (filtre de surface totale des immeubles).
  const editHref = `/recherche?queryId=${query.id}${elargie ? '&elargi=1' : ''}`;
  const [candidates, setCandidates] = useState(initialCandidates);
  const router = useRouter();
  // Page relue par le serveur (après un enregistrement, ou à son ouverture : RelireStatuts) : ses données remplacent l'état
  // local, sauf tant qu'un enregistrement est en route (la lecture pourrait le précéder).
  useEffect(() => {
    if (aucunEnregistrementEnCours()) setCandidates(initialCandidates);
  }, [initialCandidates]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [showDiscarded, setShowDiscarded] = useState(false);

  const bounds = useMemo<FilterBounds>(() => boundsOf(candidates), [candidates]);
  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;

  const surfaceReference = surfaceTarget(query);

  const [filters, setFilters] = useState<Filters>(() => ({
    nbNiveauMax: bounds.nbNiveau.max,
    anneeConstructionMax: bounds.annee.max,
    nbLotsMin: bounds.nbLots.min,
    nbLotsMax: bounds.nbLots.max,
    surfaceTolerancePct: 30,
    dateDpe: query.dateDpe ?? '',
  }));

  // La date de l'annonce peut être corrigée dans « Affiner les filtres » :
  // le niveau de confiance est recalculé sur la date effective.
  const effectiveQuery = useMemo(() => ({ ...query, dateDpe: filters.dateDpe || null }), [query, filters.dateDpe]);
  const scored = useMemo<ScoredCandidate[]>(
    () => candidates.map((c) => ({ ...c, ...scoreCandidate(effectiveQuery, c) })),
    [candidates, effectiveQuery]
  );

  const filtered = useMemo(
    () =>
      scored.filter((c) => {
        if (c.bdnbNbNiveau != null && c.bdnbNbNiveau > filters.nbNiveauMax) return false;
        if (c.bdnbAnneeConstruction != null && c.bdnbAnneeConstruction >= filters.anneeConstructionMax) return false;
        if (
          c.bdnbNbLots != null &&
          (c.bdnbNbLots < filters.nbLotsMin || c.bdnbNbLots > filters.nbLotsMax)
        )
          return false;
        // Un DPE d'immeuble entier n'a pas de surface de logement : jamais masqué par la tolérance de surface.
        if (surfaceReference != null && c.surfaceHabitable != null && c.ademePortee !== 'immeuble') {
          const lo = surfaceReference * (1 - filters.surfaceTolerancePct / 100);
          const hi = surfaceReference * (1 + filters.surfaceTolerancePct / 100);
          if (c.surfaceHabitable < lo || c.surfaceHabitable > hi) return false;
        }
        return true;
      }),
    [scored, filters, surfaceReference]
  );

  // Regroupement des DPE qui décrivent le même logement (même clé + mêmes
  // coordonnées), puis tri par pertinence (critères contredits, confirmés,
  // écart de surface — cf. lib/group.ts, lib/scoring.ts). Les groupes écartés
  // sont masqués par défaut mais restent accessibles via "Voir les écartés".
  const { groups, demoted } = useMemo(
    () => applyUniquenessRule(rankGroups(groupCandidates(filtered))),
    [filtered]
  );
  const discardedCount = groups.filter((g) => g.primary.status === 'ecarte').length;
  const ranked = useMemo(
    () => (showDiscarded ? groups : groups.filter((g) => g.primary.status !== 'ecarte')),
    [groups, showDiscarded]
  );

  // Transparence « surface seule » (lecture seule : ni niveau, ni classement) : conseil sous le titre et ancre des « Possible ».
  const adviceConfirm = confirmationAdvice(ranked);
  const firstPossibleKey = ranked.find((g) => g.primary.level === 'possible')?.key ?? null;

  // Date ou surface saisies mais aucun logement ne correspond : on le dit
  // avant la liste, qui ne contient alors que des candidats « Peu probable ».
  const hasConfirmed = (key: 'date' | 'surface') =>
    groups.some((g) => g.members.some((m) => m.confirmed.some((c) => c.key === key)));
  const noDateMatch = Boolean(effectiveQuery.dateDpe) && groups.length > 0 && !hasConfirmed('date');
  const noSurfaceMatch = surfaceReference != null && groups.length > 0 && !hasConfirmed('surface');
  // Une maison n'a ni étage, ni niveaux d'immeuble, ni lots : ces critères n'apparaissent nulle part.
  const isHouse = query.typeBien === 'maison';
  // Critères saisis qui dépendent de la BDNB : le bandeau propose de les appliquer, tant que la BDNB peut encore
  // les faire avancer (pas déjà confirmés ni tranchés par le DPE).
  const bdnbSaisis: BdnbCriterion[] = [
    query.anneeConstruction != null ? 'annee' : null,
    !isHouse && (query.nbNiveaux != null || query.nbNiveauMax != null) ? 'niveaux' : null,
    !isHouse && (query.nbLotsMin != null || query.nbLotsMax != null) ? 'lots' : null,
  ].filter((v): v is BdnbCriterion => v != null);
  const bdnbPending = useMemo(() => {
    const ids = new Set(Array.from(planEnrichment(query, candidates).candidateIdsByKey.values()).flat());
    return pendingBdnbCriteria(bdnbSaisis, scored.filter((c) => ids.has(c.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, candidates, scored]);
  const bdnbCriteria = bdnbPending.map((k) => COPY.results.refineCriterion[k]);
  // Des critères dépendent de la BDNB mais tous sont déjà confirmés ou tranchés : rien à gagner, ni bandeau ni bouton.
  const nothingToGain = bdnbSaisis.length > 0 && bdnbPending.length === 0;
  // Titre et sous-titre : calculés sur les adresses AFFICHÉES (`ranked` : après « Affiner les filtres » et
  // « Écarter »), donc ils suivent ces changements. Le niveau des adresses (règle d'unicité comprise) est
  // celui de `groups`.
  // Aucune adresse « Très probable » ni « Possible » : le titre dit qu'on n'a pas trouvé le bien, et le
  // sous-titre nomme les critères qu'aucune adresse affichée ne satisfait (contredits pour chacune).
  // Surface du DPE de la MEILLEURE adresse affichée (la première de la liste) : nommée dans le bandeau gris.
  const bestSurface = ranked[0]?.primary.surfaceHabitable ?? null;
  const noneFound = ranked.length > 0 && ranked.every((g) => g.primary.level === 'peu_probable');
  // La surface passe en premier : si elle écarte les adresses (aucune ne la confirme et au moins une la
  // contredit), on ne parle pas de la date — comparer une date à des logements déjà écartés par leur surface
  // n'a pas de sens, et le sous-titre accuserait la mauvaise cause.
  // Une surface « proche » (2 à 8 %) n'écarte pas : si une adresse l'a, on ne dit pas que la surface écarte.
  const surfaceExcludes =
    ranked.some((g) => g.primary.contradicted.some((c) => c.key === 'surface')) &&
    !hasConfirmed('surface') &&
    !ranked.some((g) => g.primary.criteria.some((c) => c.key === 'surface' && c.near));
  const unmatchedKeys = ['surface', 'date', 'annee', 'niveaux', 'niveauxTotal', 'lots'].filter((key) => {
    if (key === 'surface') return surfaceExcludes;
    if (key === 'date' && surfaceExcludes) return false;
    return ranked.every((g) => g.primary.contradicted.some((c) => c.key === key));
  });
  // Règle d'unicité : plus de 3 adresses au meilleur niveau « Possible » -> titre neutre + bandeau.
  // Les DPE d'immeuble sont hors règle d'unicité : ils ne comptent ni dans le niveau ni dans le nombre d'adresses du titre
  // (sauf s'il n'y a que cela).
  const core = ranked.some((g) => !g.primary.immeuble) ? ranked.filter((g) => !g.primary.immeuble) : ranked;
  const bestLevel = core.some((g) => g.primary.level === 'tres_probable')
    ? 'tres_probable'
    : core.some((g) => g.primary.level === 'possible')
      ? 'possible'
      : 'peu_probable';
  const bestGroups = core.filter((g) => g.primary.level === bestLevel);
  const bestCount = bestGroups.length;
  const bestCodes = bestGroups.map((g) => g.primary.codePostal);
  const tooMany = bestLevel === 'possible' && bestCount > 3;
  // Sous-titre : « Marseille 4e · 3 adresses très probables » (arrondissement si ≥ 90 % des adresses du meilleur
  // niveau y sont) ; avec le titre « N adresses possibles », l'arrondissement seul ; rien si tout est écarté.
  const subtitle = noneFound
    ? noMatchSubtitle(ranked.length, unmatchedKeys)
    : tooMany
      ? dominantDistrict(bestCodes)
      : ranked.length > 0
        ? resultsSubtitle(bestLevel, bestCodes)
        : null;
  // Conseils du bandeau : seulement les critères NON renseignés, dans cet ordre.
  const missingCriteria = [
    surfaceReference == null ? 'la surface' : null,
    query.chercherToutMarseille || wholeBigCity(query.codesPostaux ?? []) ? "l'arrondissement" : null,
    !effectiveQuery.dateDpe ? 'la date du DPE' : null,
    query.anneeConstruction == null ? "l'année" : null,
    !isHouse && query.etageMin == null ? "l'étage" : null,
  ].filter((v): v is string => v != null);

  const handleLocate = useCallback((id: string) => {
    setSelectedId(id);
    setMobileView('map');
  }, []);

  // --- Données du bâtiment (BDNB) : à la demande seulement, jamais au chargement de la page. ---
  const [enrich, setEnrich] = useState<EnrichState>('idle');
  const [affinagesRestants, setAffinagesRestants] = useState<number | null>(affinagesRestantsInit);
  const [refus, setRefus] = useState<EnrichRefus['refus'] | null>(null);
  const [cardState, setCardState] = useState<Record<string, 'loading' | 'error' | 'ratelimited' | 'nonumber' | 'absent'>>({});
  const inFlight = useRef(false);
  const pendingTargets = useMemo(() => planEnrichment(query, candidates).targets.length, [query, candidates]);
  // Zone d'outre-mer : couverture non validée, données du bâtiment (BDNB) indisponibles (lib/outre-mer.ts).
  const outreMer = zoneOutreMer(query.codesPostaux ?? []) || estOutreMer(query.codePostal);

  const mergeEnriched = useCallback((rows: CandidateRow[]) => {
    if (rows.length === 0) return;
    const bdnbOf = new Map(rows.map((r) => [r.id, candidateFromRow(r)]));
    const prev = candidatesRef.current;
    const next = prev.map((c) => {
      const u = bdnbOf.get(c.id);
      return u
        ? {
            ...c,
            bdnbAnneeConstruction: u.bdnbAnneeConstruction,
            bdnbHauteurMoyenne: u.bdnbHauteurMoyenne,
            bdnbSurfaceBatie: u.bdnbSurfaceBatie,
            bdnbNbLots: u.bdnbNbLots,
            bdnbNbNiveau: u.bdnbNbNiveau,
            bdnbDpeBatiment: u.bdnbDpeBatiment,
            bdnbEnrichedAt: u.bdnbEnrichedAt,
          }
        : c;
    });
    // Les curseurs encore « grands ouverts » suivent les nouvelles bornes : un bâtiment à 10 niveaux ne doit pas être masqué.
    const oldB = boundsOf(prev);
    const newB = boundsOf(next);
    setFilters((f) => ({
      ...f,
      nbNiveauMax: f.nbNiveauMax >= oldB.nbNiveau.max ? newB.nbNiveau.max : f.nbNiveauMax,
      anneeConstructionMax: f.anneeConstructionMax >= oldB.annee.max ? newB.annee.max : f.anneeConstructionMax,
      nbLotsMax: f.nbLotsMax >= oldB.nbLots.max ? newB.nbLots.max : f.nbLotsMax,
    }));
    setCandidates(next);
  }, []);

  async function callEnrich(candidateId?: string): Promise<EnrichResponse | EnrichRefus | null> {
    try {
      const res = await fetch(`/api/queries/${query.id}/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(candidateId ? { candidateId } : {}),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        if (b && ['quota_epuise', 'trop_rapide', 'plafond_global'].includes(b.code)) {
          return {
            refus: {
              code: b.code,
              reessayerDans: typeof b.reessayerDans === 'number' ? b.reessayerDans : null,
              renouvellement: typeof b.renouvellement === 'string' ? b.renouvellement : null,
              affinagesRestants: typeof b.affinagesRestants === 'number' ? b.affinagesRestants : null,
            },
          };
        }
        return null;
      }
      return (await res.json()) as EnrichResponse;
    } catch {
      return null;
    }
  }

  // Empreinte du classement affiché (ordre des adresses et niveau de confiance) : sert à dire la vérité
  // après « Affiner » (le classement a-t-il changé ou non ?). Figée au clic, comparée une fois le résultat fusionné.
  const rankingSignature = ranked.map((g) => `${g.key}:${g.primary.level}`).join('|');
  const signatureRef = useRef(rankingSignature);
  signatureRef.current = rankingSignature;
  const signatureBefore = useRef<string | null>(null);
  const [rankingChanged, setRankingChanged] = useState<boolean | null>(null);
  useEffect(() => {
    if (enrich === 'done' && signatureBefore.current !== null) {
      setRankingChanged(signatureBefore.current !== signatureRef.current);
      signatureBefore.current = null;
    }
  }, [enrich]);

  async function handleRefine() {
    if (inFlight.current) return; // un seul appel à la fois : un second clic ne relance rien
    inFlight.current = true;
    signatureBefore.current = signatureRef.current;
    setRankingChanged(null);
    setEnrich('loading');
    const data = await callEnrich();
    inFlight.current = false;
    if (!data) return setEnrich('error');
    if ('refus' in data) {
      setRefus(data.refus);
      if (data.refus.affinagesRestants != null) setAffinagesRestants(data.refus.affinagesRestants);
      return setEnrich(data.refus.code === 'plafond_global' ? 'plafond' : data.refus.code === 'trop_rapide' ? 'trop_rapide' : 'epuise');
    }
    mergeEnriched(data.updated);
    if (typeof data.affinagesRestants === 'number') setAffinagesRestants(data.affinagesRestants);
    if (data.plafondGlobal) setRefus({ code: 'plafond_global', reessayerDans: null, renouvellement: data.renouvellement ?? null, affinagesRestants: null });
    setEnrich(data.plafondGlobal && data.requests === 0 ? 'plafond' : data.rateLimited ? 'ratelimited' : data.failed > 0 ? 'error' : 'done');
  }

  async function handleViewBuilding(group: CandidateGroup) {
    const id = group.primary.id;
    if (cardState[id] === 'loading') return;
    setCardState((s) => ({ ...s, [id]: 'loading' }));
    const data = await callEnrich(id);
    const settle = (v: 'error' | 'ratelimited' | 'nonumber' | 'absent' | null) =>
      setCardState((s) => {
        const { [id]: _drop, ...rest } = s;
        return v ? { ...rest, [id]: v } : rest;
      });
    if (!data) return settle('error');
    if ('refus' in data) return settle(data.refus.code === 'trop_rapide' ? 'ratelimited' : 'error');
    mergeEnriched(data.updated);
    // Échec (panne, délai, limite) = « réessaie » ; réponse vide authentique de la BDNB = « pas de données », définitif.
    settle(data.rateLimited ? 'ratelimited' : data.failed > 0 ? 'error' : data.noNumber ? 'nonumber' : data.absent > 0 && data.found === 0 ? 'absent' : null);
  }

  async function patchStatus(ids: string[], nextStatus: CandidateStatus) {
    const previous = candidates;
    setCandidates((cs) => cs.map((c) => (ids.includes(c.id) ? { ...c, status: nextStatus } : c)));
    try {
      await suivreEnregistrement(
        Promise.all(
          ids.map(async (id) => {
            const res = await fetch(`/api/candidates/${id}/status`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: nextStatus }),
            });
            if (!res.ok) throw new Error(await res.text());
          })
        )
      );
    } catch {
      setCandidates(previous); // rollback si un PATCH échoue
    } finally {
      // La page affichée (« Mes biens », si on y est déjà passé) est relue et la mémoire de Next invalidée. Une navigation
      // peut faire abandonner cette relecture : les pages concernées relisent aussi à leur ouverture (RelireStatuts).
      if (aucunEnregistrementEnCours()) router.refresh();
    }
  }

  // Un groupe est géré comme un seul logement : le statut s'applique à tous ses diagnostics.
  function handleToggleKept(group: CandidateGroup) {
    patchStatus(
      group.members.map((m) => m.id),
      group.primary.status === 'confirme' ? 'a_verifier' : 'confirme'
    );
  }

  function handleToggleDiscarded(group: CandidateGroup) {
    patchStatus(
      group.members.map((m) => m.id),
      group.primary.status === 'ecarte' ? 'a_verifier' : 'ecarte'
    );
  }

  if (candidates.length === 0) {
    return (
      <>
      {chips}
      <div className="mt-8">
        <EmptyState
          icon={<SearchIllustration />}
          title={COPY.empty.title}
          description={COPY.empty.text}
        >
          <ul data-testid="explications" className="w-full max-w-md list-disc space-y-2 pl-5 text-left text-sm text-ink-secondary">
            <li>{COPY.empty.recent(finBase)}</li>
            {isHouse && <li>{COPY.empty.type}</li>}
            <li>{COPY.empty.chiffres}</li>
          </ul>
          {isHouse && !lectureSeule && <ElargirRecherche query={query} />}
          {visiteur ? (
            <Button type="button" onClick={visiteur.onModifier}>Modifier la recherche</Button>
          ) : (
            <Button href={editHref}>Modifier la recherche</Button>
          )}
          <Button variant="secondary" href="/">
            Nouvelle annonce
          </Button>
        </EmptyState>
        {outreMer && (
          <p data-testid="outre-mer-aucun-resultat" className="mt-4 text-center text-sm text-ink-secondary">{COPY.outreMer.aucunResultat}</p>
        )}
        {!lectureSeule && <p data-testid="quota-sans-resultat" className="mt-4 text-center text-sm text-muted-foreground">{COPY.quota.sansResultat}</p>}
      </div>
      </>
    );
  }

  return (
    <>
      {elargie && (
        <p data-testid="recherche-elargie" role="status" className="mb-2 text-sm text-ink-secondary">{COPY.empty.elargie}</p>
      )}
      <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">
        {noneFound ? (
          COPY.results.notFoundTitle
        ) : tooMany ? (
          COPY.results.possibleTitle(bestCount)
        ) : (
          <span lang="en">{COPY.results.title}</span>
        )}
      </h1>
      {subtitle && (
        <p data-testid="results-subtitle" className="mt-1 text-base text-ink-secondary">
          {subtitle}
        </p>
      )}
      {outreMer && (
        <p data-testid="outre-mer-encart" role="status" className="mt-3 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
          {COPY.outreMer.encart}
        </p>
      )}
      {totalAddresses != null && (
        <p data-testid="limit-notice" className="mt-1 text-sm font-bold text-ink-secondary">
          {COPY.results.bestAddresses(new Set(candidates.map((c) => groupKey(c))).size, totalAddresses)}
        </p>
      )}
      {truncatedTotal != null && (
        <p data-testid="truncated-notice" role="status" className="mt-1 text-sm font-bold text-ink-secondary">
          {COPY.results.truncated(truncatedTotal)}
        </p>
      )}
      {degradedEnergie && (
        <p data-testid="degraded-notice" role="status" className="mt-1 text-sm text-muted-foreground">
          {COPY.results.degradedEnergie}
        </p>
      )}
      {degradedPortee && (
        <p data-testid="degraded-notice-portee" role="status" className="mt-1 text-sm text-muted-foreground">
          {COPY.results.degradedPortee}
        </p>
      )}
      {degradedNiveaux && (
        <p data-testid="degraded-notice-niveaux" role="status" className="mt-1 text-sm text-muted-foreground">
          {COPY.results.degradedNiveaux}
        </p>
      )}
      {adviceConfirm && (
        <p data-testid="confirm-advice" className="mt-2 text-sm font-bold text-ink-secondary">
          {COPY.results.confirmAdvice[adviceConfirm]}
        </p>
      )}
      {chips}
      {recherchesRestantes != null && (
        <p data-testid="quota-restantes" className="mt-3 text-sm text-muted-foreground">{COPY.quota.restantes(recherchesRestantes)}</p>
      )}
    <div className="mt-6 space-y-6">
      <FiltresDynamiques
        bounds={bounds}
        filters={filters}
        onChange={setFilters}
        surfaceReferenceDisponible={surfaceReference != null}
        isHouse={isHouse}
      />

      {discardedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowDiscarded((v) => !v)}
          className="inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
        >
          {showDiscarded
            ? 'Masquer les adresses écartées'
            : `Voir les adresses écartées (${discardedCount})`}
        </button>
      )}

      {tooMany && (
        <div role="status" data-testid="too-many-banner" className="rounded-field bg-highlight px-4 py-3 text-sm font-bold text-ink">
          {COPY.results.tooMany(bestCount, missingCriteria)}
        </div>
      )}

      {/* Plusieurs adresses « Possible » (2 ou 3 : au-delà, le bandeau ci-dessus le dit déjà) sans surface saisie. */}
      {!tooMany && bestLevel === 'possible' && bestCount >= 2 && surfaceReference == null && (
        <div role="status" data-testid="add-surface-notice" className="flex flex-wrap items-center gap-3 rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
          <p>{COPY.results.addSurfaceToTell}</p>
          {visiteur ? (
            <Button type="button" onClick={visiteur.onModifier}>{COPY.results.editSearch}</Button>
          ) : (
            <Button href={editHref}>{COPY.results.editSearch}</Button>
          )}
        </div>
      )}

      {/* Date : toujours dite (avec le bouton qui la retire), même quand tous les candidats sont « Peu probable » ;
          surface : seulement si le sous-titre ne dit pas déjà ce qui ne correspond pas. */}
      {(noDateMatch || (!noneFound && noSurfaceMatch)) && (
        <div
          role="status"
          data-testid="no-match-notice"
          className="rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink"
        >
          {noDateMatch && (
            <div className="flex flex-wrap items-center gap-3">
              <p>{COPY.results.noDateMatch}</p>
              <button
                type="button"
                data-testid="relaunch-without-date"
                onClick={() => setFilters((f) => ({ ...f, dateDpe: '' }))}
                className="inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
              >
                {COPY.results.relaunchWithoutDate}
              </button>
            </div>
          )}
          {!noneFound && noSurfaceMatch && <p>{bestSurface != null ? COPY.results.noSurfaceMatchBest(fmt(bestSurface)) : COPY.results.noSurfaceMatch}</p>}
        </div>
      )}

      {outreMer && !lectureSeule && (
        <p data-testid="refine-indisponible" className="rounded-field bg-secondary px-4 py-3 text-sm text-ink">{COPY.outreMer.affinageIndisponible}</p>
      )}
      {!outreMer && !lectureSeule && ((pendingTargets > 0 && !nothingToGain) || enrich !== 'idle') && (
        <div role="status" data-testid="refine-bar" className="flex flex-wrap items-center gap-3 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
          {bdnbCriteria.length > 0 && pendingTargets > 0 && (
            <p data-testid="refine-criteria" className="font-bold">{COPY.results.refineCriteria(bdnbCriteria.map((c) => c.text), bdnbCriteria.every((c) => c.feminine) && bdnbCriteria.length === 1)}</p>
          )}
          {pendingTargets > 0 && !nothingToGain && (
            <Button
              type="button"
              variant="secondary"
              data-testid="refine-button"
              onClick={handleRefine}
              disabled={enrich === 'loading' || affinagesRestants === 0 || enrich === 'plafond'}
            >
              {enrich === 'loading'
                ? COPY.results.refineLoading
                : affinagesRestants === 0
                  ? COPY.quota.affinagesEpuises(affinagesLimite)
                  : affinagesRestants != null
                    ? COPY.quota.affinerRestants(affinagesRestants)
                    : COPY.results.refineButton}
            </Button>
          )}
          {enrich === 'loading' && <span data-testid="refine-loading" className="text-muted-foreground">{COPY.results.refineLoading}</span>}
          {enrich === 'error' && <p data-testid="bdnb-error" className="font-bold text-destructive">{COPY.results.buildingError}</p>}
          {enrich === 'trop_rapide' && refus && <p data-testid="affinage-trop-rapide" className="font-bold text-destructive">{COPY.quota.tropRapide(refus.reessayerDans ?? 60)}</p>}
          {enrich === 'epuise' && <p data-testid="affinage-epuise" className="font-bold text-destructive">{COPY.quota.affinagesEpuises(affinagesLimite)}</p>}
          {(enrich === 'plafond' || (refus?.code === 'plafond_global' && enrich !== 'idle')) && (
            <p data-testid="affinage-plafond" className="font-bold text-destructive">{COPY.quota.plafondGlobal(refus?.renouvellement ?? null)}</p>
          )}
          {enrich === 'ratelimited' && <p data-testid="bdnb-ratelimited" className="font-bold text-destructive">{COPY.results.buildingRateLimited}</p>}
          {enrich === 'done' && pendingTargets === 0 && rankingChanged !== null && (
            <p data-testid="refine-done" data-ranking-changed={rankingChanged ? 'true' : 'false'}>
              {rankingChanged ? COPY.results.refineDone : COPY.results.refineDoneUnchanged(bdnbSaisis.length > 0)}
            </p>
          )}
        </div>
      )}

      {ranked.length === 0 ? (
        <EmptyState
          title="Aucune adresse ne passe ces filtres"
          description="Essaie d'élargir les filtres ci-dessus, ou modifie la recherche."
        >
          {visiteur ? (
            <Button type="button" onClick={visiteur.onModifier}>Modifier la recherche</Button>
          ) : (
            <Button href={editHref}>Modifier la recherche</Button>
          )}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_500px]">
          <div className={mobileView === 'map' ? 'hidden lg:block' : undefined}>
            <div className="space-y-4">
              {ranked.map((g, index) => (
                <div key={g.key} id={g.key === firstPossibleKey ? POSSIBLES_ID : undefined} className="scroll-mt-4">
                <ResultCard
                  group={g}
                  rank={index + 1}
                  consoSaisie={query.consoEpMin}
                  gesSaisie={query.emissionGesMin}
                  energieSaisie={query.energieFinaleKwh}
                  isTop={index === 0 && g.primary.level !== 'peu_probable'}
                  kept={g.primary.status === 'confirme'}
                  discarded={g.primary.status === 'ecarte'}
                  onLocate={() => handleLocate(g.primary.id)}
                  onToggleKept={() => handleToggleKept(g)}
                  onToggleDiscarded={() => handleToggleDiscarded(g)}
                  buildingState={cardState[g.primary.id] ?? (g.primary.bdnbEnrichedAt != null ? 'loaded' : 'idle')}
                  buildingReused={isReusedFromPrevious(g.primary.bdnbEnrichedAt, query.createdAt)}
                  onViewBuilding={outreMer || lectureSeule ? undefined : () => handleViewBuilding(g)}
                  lectureSeule={lectureSeule}
                  commune={communes[g.primary.id] ?? null}
                  isHouse={isHouse}
                  surfaceOnlyOthers={confirmedOnSurfaceOnly(g.primary) ? othersWithSameConsoGesAndNearSurface(g, groups) : null}
                  possiblesHref={firstPossibleKey != null ? `#${POSSIBLES_ID}` : null}
                />
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setMobileView('map')}
              className="mt-4 block w-full rounded-full border-2 border-ink py-3 text-center text-sm font-bold text-ink lg:hidden"
            >
              Voir la carte
            </button>
          </div>

          <div className={mobileView === 'list' ? 'hidden lg:block' : 'lg:sticky lg:top-6'}>
            {ranked.some((g) => hasMapPosition(g.primary)) ? (
              <>
                <CarteCandidats candidates={ranked.map((g) => g.primary)} selectedId={selectedId} onMarkerClick={setSelectedId} firstCodePostal={query.codesPostaux?.[0] ?? query.codePostal} communeCenter={communeCenter} />
                <CarteLegende />
              </>
            ) : (
              <p data-testid="map-unavailable" role="status" className="rounded-card border border-border bg-card p-6 text-center text-sm text-ink-secondary">
                {COPY.results.mapUnavailable}
              </p>
            )}
            <button
              type="button"
              onClick={() => setMobileView('list')}
              className="mt-4 block w-full rounded-full border-2 border-ink py-3 text-center text-sm font-bold text-ink lg:hidden"
            >
              Voir la liste
            </button>
          </div>
        </div>
      )}

      <p className="text-center text-xs text-muted-foreground">
        Résultats classés par pertinence, d&apos;après les diagnostics publics.
      </p>
    </div>
    </>
  );
}

function SearchIllustration() {
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" fill="none" aria-hidden="true">
      <circle cx="31" cy="31" r="18" stroke="#14213D" strokeWidth="3" fill="none" />
      <line x1="44" y1="44" x2="60" y2="60" stroke="#14213D" strokeWidth="3" strokeLinecap="round" />
      <circle cx="31" cy="31" r="18" fill="#FFE066" fillOpacity="0.4" />
      <text x="31" y="38" textAnchor="middle" fontSize="20" fontWeight="800" fill="#14213D">
        ?
      </text>
    </svg>
  );
}
