import { searchQueryFromRow, type SearchQueryRow } from '../lib/db';
import { noMatchSubtitle } from '../lib/copy';
import { streetOnly } from '../lib/format-address';
import { test, expect } from '@playwright/test';
import { scoreCandidate, compareRelevance, parsePeriode, type ScoringQuery, type ScorableCandidate } from '../lib/scoring';
import { groupCandidates, rankGroups } from '../lib/group';
import type { ScoredCandidate } from '../lib/scoring';

// Niveaux de confiance (fiabilité du moteur). Tests purs : aucune
// donnée manquante ne compte comme « réussie », seuls les critères
// discriminants confirmés (surface ±2 %, date, année ±1 ; pas l'étage, déjà un
// pré-filtre ADEME) portent
// « Très probable », un critère contredit donne « Peu probable ».

const BASE_QUERY: ScoringQuery = {
  consoEpMin: 148,
  emissionGesMin: 32,
  surfaceMin: null,
  surfaceMax: null,
  etageMin: null,
  dateDpe: null,
  anneeConstruction: null,
  nbNiveauMax: null,
  nbLotsMin: null,
  nbLotsMax: null,
};

function candidate(overrides: Partial<ScorableCandidate> = {}): ScorableCandidate {
  return {
    consoEp: 148,
    emissionGes: 32,
    surfaceHabitable: null,
    dateEtablissementDpe: null,
    dateVisiteDiagnostiqueur: null,
    dateReceptionDpe: null,
    anneeConstructionAdeme: null,
    periodeConstruction: null,
    bdnbAnneeConstruction: null,
    bdnbNbNiveau: null,
    bdnbNbLots: null,
    ...overrides,
  };
}

/** Surface 54,98 m² ±15 % (fenêtre de la recherche), comme le cas Bien'ici. */
const BIENICI: ScoringQuery = {
  ...BASE_QUERY,
  surfaceMin: 54.98 * 0.85,
  surfaceMax: 54.98 * 1.15,
  etageMin: 0,
};

test('rien de saisi au-delà de conso et GES : « Possible » (rien de discriminant confirmé)', () => {
  const s = scoreCandidate(BASE_QUERY, candidate());
  expect(s.level).toBe('possible');
  expect(s.confirmed.map((c) => c.key)).toEqual(['conso', 'ges']);
  expect(s.contradicted).toHaveLength(0);
});

test('surface à ±2 % confirmée : « Très probable »', () => {
  const s = scoreCandidate(BIENICI, candidate({ surfaceHabitable: 55.4 }));
  expect(s.level).toBe('tres_probable');
  expect(s.confirmed.map((c) => c.key)).toContain('surface');
});

test('surface hors ±2 % : critère contredit, « Peu probable »', () => {
  const s = scoreCandidate(BIENICI, candidate({ surfaceHabitable: 52.3 }));
  expect(s.level).toBe('peu_probable');
  expect(s.contradicted.map((c) => c.key)).toEqual(['surface']);
});

test('surface inconnue : non vérifiée, ne contredit pas', () => {
  const s = scoreCandidate({ ...BIENICI, etageMin: null }, candidate({ surfaceHabitable: null }));
  expect(s.unverified.map((c) => c.key)).toContain('surface');
  expect(s.level).toBe('possible');
});

test('étage saisi (déjà filtre exact ADEME) : affiché confirmé, mais ne suffit pas à « Très probable »', () => {
  const s = scoreCandidate({ ...BASE_QUERY, etageMin: 0 }, candidate());
  expect(s.confirmed.map((c) => c.key)).toContain('etage');
  expect(s.confirmed.find((c) => c.key === 'etage')?.discriminating).toBe(false);
  expect(s.level).toBe('possible');
  // Avec une surface à ±2 % en plus, c'est la surface qui porte « Très probable ».
  const withSurface = scoreCandidate(
    { ...BASE_QUERY, etageMin: 0, surfaceMin: 54.98 * 0.85, surfaceMax: 54.98 * 1.15 },
    candidate({ surfaceHabitable: 55 })
  );
  expect(withSurface.level).toBe('tres_probable');
});

test('date : confirmée par l’une des trois dates ADEME (établissement, visite, réception)', () => {
  const q = { ...BASE_QUERY, dateDpe: '2026-05-19' };
  for (const field of ['dateEtablissementDpe', 'dateVisiteDiagnostiqueur', 'dateReceptionDpe'] as const) {
    const s = scoreCandidate(q, candidate({ [field]: '2026-05-19' }));
    expect(s.level, field).toBe('tres_probable');
  }
});

test('date : contredite si les dates connues ne correspondent à aucune', () => {
  const s = scoreCandidate(
    { ...BASE_QUERY, dateDpe: '2026-05-19' },
    candidate({ dateEtablissementDpe: '2026-02-17', dateVisiteDiagnostiqueur: '2025-08-27' })
  );
  expect(s.level).toBe('peu_probable');
  expect(s.contradicted.map((c) => c.key)).toEqual(['date']);
});

test('date : aucune date connue = non vérifiée, jamais confirmée ni contredite', () => {
  const s = scoreCandidate({ ...BASE_QUERY, dateDpe: '2026-05-19' }, candidate());
  expect(s.unverified.map((c) => c.key)).toEqual(['date']);
  expect(s.level).toBe('possible');
});

test('donnée BDNB absente : le critère sort du score (non vérifié), il ne compte plus comme réussi', () => {
  const q = { ...BASE_QUERY, nbNiveauMax: 3, nbLotsMin: 10, nbLotsMax: 15 };
  const s = scoreCandidate(q, candidate());
  expect(s.unverified.map((c) => c.key)).toEqual(['niveaux', 'lots']);
  expect(s.confirmed.map((c) => c.key)).toEqual(['conso', 'ges']);
  expect(s.level).toBe('possible');
});

test('année saisie = année du bâtiment ±1 (plus une borne « avant »)', () => {
  const q = { ...BASE_QUERY, anneeConstruction: 1950 };
  expect(scoreCandidate(q, candidate({ bdnbAnneeConstruction: 1951 })).level).toBe('tres_probable');
  expect(scoreCandidate(q, candidate({ bdnbAnneeConstruction: 1950 })).level).toBe('tres_probable');
  expect(scoreCandidate(q, candidate({ bdnbAnneeConstruction: 1953 })).level).toBe('peu_probable');
  // Un bâtiment plus ancien que l'année saisie n'est PAS « conforme » : ce n'est plus une borne.
  expect(scoreCandidate(q, candidate({ bdnbAnneeConstruction: 1900 })).level).toBe('peu_probable');
});

test('année : secours sur l’année puis la période ADEME quand BDNB n’a rien', () => {
  const q = { ...BASE_QUERY, anneeConstruction: 1950 };
  expect(scoreCandidate(q, candidate({ anneeConstructionAdeme: 1950 })).level).toBe('tres_probable');
  // Période compatible : trop large pour confirmer -> non vérifié.
  const compat = scoreCandidate(q, candidate({ periodeConstruction: '1948-1974' }));
  expect(compat.unverified.map((c) => c.key)).toContain('annee');
  expect(compat.level).toBe('possible');
  // Période incompatible : contredit.
  expect(scoreCandidate(q, candidate({ periodeConstruction: 'avant 1948' })).level).toBe('peu_probable');
});

test('parsePeriode', () => {
  expect(parsePeriode('1948-1974')).toEqual([1948, 1974]);
  expect(parsePeriode('avant 1948')).toEqual([Number.NEGATIVE_INFINITY, 1947]);
  expect(parsePeriode('après 2021')).toEqual([2022, Number.POSITIVE_INFINITY]);
  expect(parsePeriode('n’importe quoi')).toBeNull();
  expect(parsePeriode(null)).toBeNull();
});

test('cas Bien’ici (54,98 m², RDC, DPE du 19/05/2026) : les 4 candidats ADEME sont « Peu probable »', () => {
  const q: ScoringQuery = { ...BIENICI, dateDpe: '2026-05-19' };
  const rows = [
    { name: 'Impasse Fissiaux', surfaceHabitable: 63.1, dateEtablissementDpe: '2026-02-17', dateVisiteDiagnostiqueur: '2025-08-27', dateReceptionDpe: '2026-02-17' },
    { name: 'Boulevard de Roux Prolongé', surfaceHabitable: 52.3, dateEtablissementDpe: '2025-07-16', dateVisiteDiagnostiqueur: '2025-07-15', dateReceptionDpe: '2025-07-16' },
    { name: '14 rue Édouard Deiss', surfaceHabitable: 60.9, dateEtablissementDpe: '2026-09-29', dateVisiteDiagnostiqueur: null, dateReceptionDpe: '2026-09-29' },
  ];
  for (const r of rows) {
    const s = scoreCandidate(q, candidate(r));
    expect(s.level, r.name).toBe('peu_probable');
    expect(s.contradicted.map((c) => c.key).sort(), r.name).toEqual(['date', 'surface']);
  }
});

test('non-régression cas de référence 25 boulevard Boisson : « Très probable », tout confirmé', () => {
  const q: ScoringQuery = {
    consoEpMin: 206,
    emissionGesMin: 8,
    surfaceMin: 86 * 0.85,
    surfaceMax: 86 * 1.15,
    etageMin: null,
    dateDpe: null,
    anneeConstruction: 1900,
    nbNiveauMax: 3,
    nbLotsMin: 10,
    nbLotsMax: 15,
  };
  const s = scoreCandidate(
    q,
    candidate({
      consoEp: 206,
      emissionGes: 8,
      surfaceHabitable: 85.9,
      dateEtablissementDpe: '2026-07-02',
      bdnbAnneeConstruction: 1900,
      bdnbNbNiveau: 3,
      bdnbNbLots: 10,
    })
  );
  expect(s.level).toBe('tres_probable');
  expect(s.contradicted).toHaveLength(0);
  expect(s.unverified).toHaveLength(0);
  expect(s.confirmed.map((c) => c.key).sort()).toEqual(['annee', 'conso', 'ges', 'lots', 'niveaux', 'surface']);
});

test('tri par pertinence : contredits d’abord moins, puis plus de confirmés, puis surface la plus proche', () => {
  const q = BIENICI;
  const near = scoreCandidate(q, candidate({ surfaceHabitable: 55.0 }));
  const farButOk = scoreCandidate({ ...q, surfaceMin: 40, surfaceMax: 70 }, candidate({ surfaceHabitable: 55.0 }));
  const contradicted = scoreCandidate(q, candidate({ surfaceHabitable: 52.3 }));
  const unknown = scoreCandidate(q, candidate({ surfaceHabitable: null }));
  expect(compareRelevance(near, contradicted)).toBeLessThan(0);
  expect(compareRelevance(contradicted, near)).toBeGreaterThan(0);
  expect(compareRelevance(near, unknown)).toBeLessThan(0); // plus de critères confirmés
  expect(compareRelevance(unknown, contradicted)).toBeLessThan(0); // aucun contredit avant un contredit
  expect(farButOk.level).toBe('tres_probable');
});

// --- Regroupement ---

type Scored = ScoredCandidate;
function scored(id: string, overrides: Partial<Scored>, query: ScoringQuery = BIENICI): Scored {
  const base = {
    id,
    queryId: 'q',
    ademeNumero: id,
    identifiantBan: '13204_3495',
    adresse: 'Impasse fissiaux 13004 Marseille',
    codePostal: '13004',
    latitude: 43.302314,
    longitude: 5.396102,
    status: 'a_verifier',
    notes: null,
    createdAt: '2026-12-06T10:00:00Z',
    bdnbHauteurMoyenne: null,
    bdnbSurfaceBatie: null,
    bdnbDpeBatiment: null,
    bdnbEnrichedAt: null,
    ...candidate({ surfaceHabitable: 63.1, dateEtablissementDpe: '2026-02-17' }),
    ...overrides,
  } as unknown as Scored;
  return { ...base, ...scoreCandidate(query, base) };
}

test('deux DPE du même logement (même clé, mêmes coordonnées) : une seule carte « 2 diagnostics »', () => {
  const groups = groupCandidates([scored('2613E0458551H', {}), scored('2613E0458515X', {})]);
  expect(groups).toHaveLength(1);
  expect(groups[0].members.map((m) => m.ademeNumero).sort()).toEqual(['2613E0458515X', '2613E0458551H']);
});

test('même clé mais coordonnées différentes, ou clé différente : pas de regroupement', () => {
  expect(groupCandidates([scored('a', {}), scored('b', { latitude: 43.31 })])).toHaveLength(2);
  expect(groupCandidates([scored('a', {}), scored('b', { identifiantBan: '13204_8167' })])).toHaveLength(2);
});

test('rankGroups : à pertinence égale, l’ordre d’arrivée est conservé ; un peu probable passe après', () => {
  const ok = scored('ok', { identifiantBan: 'k1', surfaceHabitable: 55 });
  const ko = scored('ko', { identifiantBan: 'k2', surfaceHabitable: 63.1 });
  const ok2 = scored('ok2', { identifiantBan: 'k3', surfaceHabitable: 55 });
  const ranked = rankGroups(groupCandidates([ko, ok, ok2]));
  expect(ranked.map((g) => g.primary.id)).toEqual(['ok', 'ok2', 'ko']);
});

test('ancienne ligne annee_construction_max = 1955 : année ignorée, aucun critère « année », niveau inchangé', () => {
  const row = { id: 'q', annee_construction_max: 1955 } as unknown as SearchQueryRow;
  const q = { ...BASE_QUERY, anneeConstruction: searchQueryFromRow(row).anneeConstruction };
  expect(q.anneeConstruction).toBeNull();
  const nouvelle = searchQueryFromRow({ id: 'q', annee_construction: 1950 } as unknown as SearchQueryRow);
  expect(nouvelle.anneeConstruction).toBe(1950);
  const c = candidate({ bdnbAnneeConstruction: 1900 });
  const avec = scoreCandidate(q, c);
  const sans = scoreCandidate({ ...BASE_QUERY }, c);
  expect(avec.criteria.some((x) => x.key === 'annee')).toBe(false);
  expect(avec.level).toBe(sans.level);
});

test('sous-titre « aucune ne correspond » : critères nommés, singulier et pluriel', () => {
  expect(noMatchSubtitle(3, ['surface', 'date'])).toBe('3 adresses ont le même DPE, mais aucune ne correspond à la surface ni à la date.');
  expect(noMatchSubtitle(2, ['surface'])).toBe('2 adresses ont le même DPE, mais aucune ne correspond à la surface.');
  expect(noMatchSubtitle(1, ['date'])).toBe('1 adresse a le même DPE, mais elle ne correspond pas à la date.');
  expect(noMatchSubtitle(2, ['surface', 'date', 'annee'])).toContain("à la surface, à la date ni à l'année de construction");
  expect(noMatchSubtitle(4, [])).not.toContain('probables');
});

test('streetOnly : retire code postal et ville', () => {
  expect(streetOnly('25 BOULEVARD BOISSON 13004 MARSEILLE')).toBe('25 BOULEVARD BOISSON');
  expect(streetOnly('Impasse fissiaux 13004 Marseille 4e Arrondissement')).toBe('Impasse fissiaux');
  expect(streetOnly('Rue sans code postal')).toBe('Rue sans code postal');
});
