import { sanitizeAdemeEtage } from '../lib/ademe';
import { inReadingWindow, readingRangeClause, readingWindow } from '../lib/reading-window';
import { searchQueryFromRow, type SearchQueryRow } from '../lib/db';
import { noMatchSubtitle } from '../lib/copy';
import { streetOnly } from '../lib/format-address';
import { test, expect } from '@playwright/test';
import { scoreCandidate, compareRelevance, comparePreRank, evidenceWeight, parsePeriode, type ScoringQuery, type ScorableCandidate } from '../lib/scoring';
import { groupCandidates, rankGroups, keepBestAddresses, applyUniquenessRule } from '../lib/group';
import { dpeDateWarning, dominantDistrict } from '../lib/copy';
import { hasStreetNumber } from '../lib/format-address';
import { newSearchQuerySchema } from '../types/dpe';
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
    etageAdeme: null,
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

test('surface à plus de 8 % : critère contredit, « Peu probable » (60 m² pour 55 = 9,1 %)', () => {
  const s = scoreCandidate(BIENICI, candidate({ surfaceHabitable: 60 }));
  expect(s.level).toBe('peu_probable');
  expect(s.contradicted.map((c) => c.key)).toEqual(['surface']);
});

test('surface entre 2 et 8 % : « proche », ni confirmée ni contredite (52,3 m² pour 55 = 4,9 %)', () => {
  const s = scoreCandidate(BIENICI, candidate({ surfaceHabitable: 52.3 }));
  expect(s.contradicted).toHaveLength(0);
  expect(s.unverified.map((c) => c.key)).toContain('surface');
  expect(s.level).toBe('possible');
});

test('surface inconnue : non vérifiée, ne contredit pas', () => {
  const s = scoreCandidate({ ...BIENICI, etageMin: null }, candidate({ surfaceHabitable: null }));
  expect(s.unverified.map((c) => c.key)).toContain('surface');
  expect(s.level).toBe('possible');
});

test('étage : critère confirmé / non vérifié, jamais contredit, jamais discriminant ; libellés par cas', () => {
  const at = (annonce: number | null, dpe: number | null, over: Partial<ScorableCandidate> = {}) =>
    scoreCandidate({ ...BASE_QUERY, etageMin: annonce }, candidate({ etageAdeme: dpe, ...over }));

  // Annonce ≥ 1 et DPE = même étage non nul : confirmé.
  expect(at(5, 5).etage).toEqual({ status: 'confirmed', label: 'Étage 5 confirmé' });
  expect(at(5, 5).confirmed.map((c) => c.key)).toContain('etage');
  // Annonce 0 et DPE 0 : non vérifié, libellé neutre.
  expect(at(0, 0).etage).toEqual({ status: 'unverified', label: "Rez-de-chaussée dans l'annonce et le DPE (valeur fréquente par défaut)" });
  expect(at(0, 0).unverified.map((c) => c.key)).toContain('etage');
  expect(at(0, 0).confirmed.map((c) => c.key)).not.toContain('etage');
  // DPE à 0 et annonce ≥ 1 : non comparable (ligne d'information, pas un critère).
  expect(at(5, 0).etage).toEqual({ status: 'non_comparable', label: 'Étage : non comparable (0 dans le DPE, valeur fréquente par défaut)' });
  expect(at(5, 0).criteria.map((c) => c.key)).not.toContain('etage');
  // DPE non nul et étage différent : non vérifié, « souvent peu fiable ».
  expect(at(5, 3).etage).toEqual({ status: 'unverified', label: "Étage : 5 dans l'annonce, 3 dans le DPE, souvent peu fiable" });
  expect(at(5, 3).unverified.map((c) => c.key)).toContain('etage');
  // DPE sans étage ; annonce sans étage.
  expect(at(5, null).etage).toEqual({ status: 'absent', label: 'Étage absent du DPE' });
  expect(at(null, 3).etage).toEqual({ status: 'not_entered', label: 'Étage non renseigné' });
  expect(at(null, null).etage!.status).toBe('not_entered');
  // DPE d'immeuble : non comparable, quelle que soit la valeur.
  for (const dpe of [0, 5, null]) expect(at(5, dpe, { ademePortee: 'immeuble' }).etage).toEqual({ status: 'non_comparable', label: "Étage : non comparable (DPE d'immeuble)" });

  // Jamais de contradiction, jamais discriminant, aucun effet sur le niveau.
  const sans = at(null, null);
  for (const [a, d] of [[5, 5], [0, 0], [5, 0], [5, 3], [5, null], [0, 4]] as const) {
    const s = at(a, d);
    expect(s.contradicted).toHaveLength(0);
    expect(s.criteria.filter((c) => c.key === 'etage').every((c) => !c.discriminating)).toBe(true);
    expect(s.level).toBe(sans.level);
  }
  // Même avec une surface à ±2 % : un étage non vérifié ne fait pas descendre un « Très probable » ; un étage confirmé seul n'en crée pas.
  const q = { ...BASE_QUERY, etageMin: 5, surfaceMin: 54.98 * 0.85, surfaceMax: 54.98 * 1.15 };
  expect(scoreCandidate(q, candidate({ surfaceHabitable: 55, etageAdeme: 3 })).level).toBe('tres_probable');
  expect(scoreCandidate(q, candidate({ surfaceHabitable: 55, etageAdeme: 0 })).level).toBe('tres_probable');
  expect(at(5, 5).level).toBe(at(5, 3).level);
});

test('étage confirmé : sans poids de preuve, hors décompte ; passe avant les autres à confiance égale seulement', () => {
  const q = { ...BASE_QUERY, etageMin: 5 };
  const conf = scoreCandidate(q, candidate({ etageAdeme: 5 }));
  const diff = scoreCandidate(q, candidate({ etageAdeme: 3 }));
  const none = scoreCandidate(q, candidate({ etageAdeme: 0 }));
  expect(evidenceWeight(conf)).toBe(evidenceWeight(diff));
  // À confiance égale : l'étage confirmé d'abord (même avec un DPE plus ancien), dans les deux comparateurs.
  const recent = (s: ReturnType<typeof scoreCandidate>) => ({ ...s, dpeDate: '2026-06-01', dpeNumero: 'A' });
  const old = (s: ReturnType<typeof scoreCandidate>) => ({ ...s, dpeDate: '2024-01-01', dpeNumero: 'B' });
  expect(compareRelevance(old(conf), recent(diff))).toBeLessThan(0);
  expect(compareRelevance(old(conf), recent(none))).toBeLessThan(0);
  expect(comparePreRank(old(conf), recent(diff))).toBeLessThan(0);
  // Sans étage confirmé de part et d'autre : le départage par date reste inchangé.
  expect(compareRelevance(recent(diff), old(none))).toBeLessThan(0);
  // Un niveau supérieur passe toujours avant un étage confirmé.
  const qs = { ...q, surfaceMin: 54.98 * 0.85, surfaceMax: 54.98 * 1.15 };
  const tres = scoreCandidate(qs, candidate({ surfaceHabitable: 55, etageAdeme: 3 }));
  const possible = scoreCandidate(qs, candidate({ surfaceHabitable: 62, etageAdeme: 5 }));
  expect(tres.level).toBe('tres_probable');
  expect(possible.level).not.toBe('tres_probable');
  expect(compareRelevance(tres, possible)).toBeLessThan(0);
});

test('ADEME : l\'étage n\'est jamais dans la requête, valeurs invalides -> null', () => {
  expect(sanitizeAdemeEtage(5)).toBe(5);
  expect(sanitizeAdemeEtage('3')).toBe(3);
  expect(sanitizeAdemeEtage(2.5)).toBeNull();
  expect(sanitizeAdemeEtage('RDC')).toBeNull();
  expect(sanitizeAdemeEtage(null)).toBeNull();
  expect(sanitizeAdemeEtage(9999)).toBeNull();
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

test('année précise : ≤ 1 an confirmée, 2 à 5 ans « proche », > 5 ans contredite (plafonnée à « Possible » si seule)', () => {
  const q = { ...BASE_QUERY, anneeConstruction: 1950 };
  const annee = (y: number) => {
    const s = scoreCandidate(q, candidate({ bdnbAnneeConstruction: y }));
    return { crit: s.criteria.find((c) => c.key === 'annee')!, level: s.level };
  };
  expect(annee(1951)).toMatchObject({ level: 'tres_probable', crit: { status: 'confirmed' } });
  expect(annee(1950)).toMatchObject({ level: 'tres_probable', crit: { status: 'confirmed' } });
  expect(annee(1949).crit.status).toBe('confirmed');
  // 2 à 5 ans : « proche » — non vérifiée, ne contredit pas, ne rend pas « Très probable » à elle seule.
  for (const y of [1952, 1953, 1955, 1945]) {
    expect(annee(y).crit, String(y)).toMatchObject({ status: 'unverified', near: true });
    expect(annee(y).level, String(y)).toBe('possible');
  }
  expect(annee(1953).crit.label).toBe('année proche : 1953 (BDNB)');
  // > 5 ans : contredite, mais SEULE elle plafonne à « Possible » (jamais « Peu probable »).
  for (const y of [1956, 1944, 1900, 1920]) {
    expect(annee(y).crit, String(y)).toMatchObject({ status: 'contradicted' });
    expect(annee(y).level, String(y)).toBe('possible');
  }
  expect(annee(1920).crit.label).toBe('année différente : 1920 (BDNB)');
});

test('année : secours sur l’année puis la période ADEME quand BDNB n’a rien', () => {
  const q = { ...BASE_QUERY, anneeConstruction: 1950 };
  expect(scoreCandidate(q, candidate({ anneeConstructionAdeme: 1950 })).level).toBe('tres_probable');
  // Période compatible (dans la période, à 1 an près) : trop large pour confirmer -> non vérifié.
  const compat = scoreCandidate(q, candidate({ periodeConstruction: '1948-1974' }));
  expect(compat.unverified.map((c) => c.key)).toContain('annee');
  expect(compat.criteria.find((c) => c.key === 'annee')!.near).toBeUndefined();
  expect(compat.level).toBe('possible');
  // Hors période de 2 à 3 ans : « proche » (1950 pour « avant 1948 » : 3 ans après 1947).
  const proche = scoreCandidate(q, candidate({ periodeConstruction: 'avant 1948' }));
  expect(proche.criteria.find((c) => c.key === 'annee')).toMatchObject({ status: 'unverified', near: true, label: 'année proche : période du DPE avant 1948' });
  expect(proche.level).toBe('possible');
  // Bornes : 1948 (1 an hors période « avant 1948 ») non vérifiée simple ; 1951 (4 ans) contredite.
  const q1948 = { ...BASE_QUERY, anneeConstruction: 1948 };
  expect(scoreCandidate(q1948, candidate({ periodeConstruction: 'avant 1948' })).criteria.find((c) => c.key === 'annee')).toMatchObject({ status: 'unverified' });
  expect(scoreCandidate(q1948, candidate({ periodeConstruction: 'avant 1948' })).criteria.find((c) => c.key === 'annee')!.near).toBeUndefined();
  const q1951 = { ...BASE_QUERY, anneeConstruction: 1951 };
  const loin = scoreCandidate(q1951, candidate({ periodeConstruction: 'avant 1948' }));
  expect(loin.criteria.find((c) => c.key === 'annee')).toMatchObject({ status: 'contradicted', label: 'année différente : période du DPE avant 1948' });
  expect(loin.level).toBe('possible'); // contredite seule : plafonnée à « Possible »
});

test('année contredite : plafond « Possible » seulement si elle est SEULE ; surface / date contredites ou 2 contradictions : « Peu probable »', () => {
  const q: ScoringQuery = { ...BASE_QUERY, anneeConstruction: 1950, surfaceMin: 55 * 0.85, surfaceMax: 55 * 1.15, dateDpe: '2026-05-19' };
  const base = { bdnbAnneeConstruction: 1920, surfaceHabitable: 55, dateVisiteDiagnostiqueur: '2026-05-19' };
  // Année contredite seule, avec surface et date confirmées : « Possible » (plafond), pas « Très probable » ni « Peu probable ».
  expect(scoreCandidate(q, candidate(base)).level).toBe('possible');
  // + date contredite : 2 contradictions.
  expect(scoreCandidate(q, candidate({ ...base, dateVisiteDiagnostiqueur: '2025-01-01' })).level).toBe('peu_probable');
  // + surface contredite (> 8 %).
  expect(scoreCandidate(q, candidate({ ...base, surfaceHabitable: 65 })).level).toBe('peu_probable');
  // Surface ou date contredite SEULE (année correcte) : « Peu probable », inchangé.
  expect(scoreCandidate(q, candidate({ ...base, bdnbAnneeConstruction: 1950, surfaceHabitable: 65 })).level).toBe('peu_probable');
  expect(scoreCandidate(q, candidate({ ...base, bdnbAnneeConstruction: 1950, dateVisiteDiagnostiqueur: '2025-01-01' })).level).toBe('peu_probable');
  // Niveaux d'immeuble contredits (BDNB) seuls : « Peu probable », inchangé.
  expect(scoreCandidate({ ...BASE_QUERY, nbNiveauMax: 3 }, candidate({ bdnbNbNiveau: 6 })).level).toBe('peu_probable');
  // Une année « proche » (2 à 5 ans) n'est jamais « Très probable » à elle seule.
  expect(scoreCandidate({ ...BASE_QUERY, anneeConstruction: 1950 }, candidate({ bdnbAnneeConstruction: 1954 })).level).toBe('possible');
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
    // Roux Prolongé (52,3 m², 4,9 %) : surface « proche », seule la date est contredite ; les deux autres : surface (> 8 %) et date.
    expect(s.contradicted.map((c) => c.key).sort(), r.name).toEqual(r.surfaceHabitable === 52.3 ? ['date'] : ['date', 'surface']);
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
  const contradicted = scoreCandidate(q, candidate({ surfaceHabitable: 60 }));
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

test('conso / GES : confirmés dans [n − 0,5 ; n + 1,0[ (171,5 inclus, 172,99 oui, 173 non), sans effet sur le niveau ni le classement', () => {
  const q = { ...BASE_QUERY, consoEpMin: 172, emissionGesMin: 26 };
  const exact = scoreCandidate(q, candidate({ consoEp: 172, emissionGes: 26 }));
  const arrondi = scoreCandidate(q, candidate({ consoEp: 171.6, emissionGes: 26 }));
  const limite = scoreCandidate(q, candidate({ consoEp: 171.5, emissionGes: 25.5 }));
  const hors = scoreCandidate(q, candidate({ consoEp: 400, emissionGes: 26 }));
  for (const s of [exact, arrondi, limite]) {
    expect(s.confirmed.map((c) => c.key)).toEqual(['conso', 'ges']);
    expect(s.level).toBe(exact.level);
    expect(compareRelevance(s, exact)).toBe(0);
  }
  expect(hors.unverified.map((c) => c.key)).toEqual(['conso']);
});

test('limite des 100 meilleures adresses : après classement, diagnostics d\'une même adresse gardés ensemble', () => {
  const q = { ...BASE_QUERY, surfaceMin: 51, surfaceMax: 69 }; // cible 60
  const mk = (i: number, surface: number, key = `k${i}`) => ({
    candidate: { identifiantBan: key, adresse: `a${i}`, latitude: 43 + i / 1e4, longitude: 5 },
    score: scoreCandidate(q, candidate({ surfaceHabitable: surface })),
  });
  const items = [
    ...Array.from({ length: 6 }, (_, i) => mk(i, 55)), // « possible » : surface hors ±2 %
    mk(6, 60), // « très probable », en dernier chez l'ADEME
    { ...mk(7, 60.2), candidate: { identifiantBan: 'k6', adresse: 'a6', latitude: 43 + 6 / 1e4, longitude: 5 } }, // 2e diagnostic de la même adresse
  ];
  const { keptIndexes, totalAddresses } = keepBestAddresses(items, 3);
  expect(totalAddresses).toBe(7);
  expect(keptIndexes).toContain(6);
  expect(keptIndexes).toContain(7); // même adresse : les deux diagnostics restent
  expect(keptIndexes).toHaveLength(4); // 3 adresses (la meilleure + 2), 4 lignes
  expect(keepBestAddresses(items, 100).keptIndexes).toHaveLength(8);
});

test('règle d\'unicité : ≤ 3 adresses « Très probable » conservées ; au-delà, toutes « Possible », ordre inchangé', () => {
  const q = { ...BASE_QUERY, surfaceMin: 51, surfaceMax: 69 }; // cible 60
  const mk = (n: number): ScoredCandidate[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `c${i}`, identifiantBan: `k${i}`, adresse: `a${i}`, latitude: 43 + i / 1e4, longitude: 5,
      ...candidate({ surfaceHabitable: 60 + i * 0.1 }), ...scoreCandidate(q, candidate({ surfaceHabitable: 60 + i * 0.1 })),
    } as unknown as ScoredCandidate));
  for (const n of [1, 3]) {
    const r = applyUniquenessRule(rankGroups(groupCandidates(mk(n))));
    expect(r.demoted).toBe(false);
    expect(r.groups.every((g) => g.primary.level === 'tres_probable')).toBe(true);
  }
  const base = rankGroups(groupCandidates(mk(4)));
  expect(base.every((g) => g.primary.level === 'tres_probable')).toBe(true);
  const r = applyUniquenessRule(base);
  expect(r.demoted).toBe(true);
  expect(r.groups.every((g) => g.primary.level === 'possible' && g.members.every((m) => m.level === 'possible'))).toBe(true);
  expect(r.groups.map((g) => g.key)).toEqual(base.map((g) => g.key)); // ordre inchangé
});

test('date du DPE improbable : avant juillet 2021 ou dans le futur', () => {
  const today = '2026-12-06';
  expect(dpeDateWarning('2021-06-30', today)).toContain('trop ancienne');
  expect(dpeDateWarning('2021-07-01', today)).toBeNull();
  expect(dpeDateWarning('2026-12-06', today)).toBeNull();
  expect(dpeDateWarning('2026-12-07', today)).toContain('futur');
  expect(dpeDateWarning('', today)).toBeNull();
});

test('adresse sans numéro de voie ; arrondissement seul', () => {
  expect(hasStreetNumber('25 BOULEVARD BOISSON 13004 MARSEILLE')).toBe(true);
  expect(hasStreetNumber('Avenue rampal 13004 Marseille')).toBe(false);
  expect(hasStreetNumber('3bis Rue de la Paix 13001 Marseille')).toBe(true);
  expect(dominantDistrict(['13004', '13004'])).toBe('Marseille 4e');
  expect(dominantDistrict(['13004', '13005'])).toBeNull();
});

test('garde-fou de volume : GES ou surface requis (pas l\'étage)', () => {
  const base = { consoEp: 150, codesPostaux: [], chercherToutMarseille: true };
  expect(newSearchQuerySchema.safeParse(base).success).toBe(false); // conso seule
  expect(newSearchQuerySchema.safeParse({ ...base, etage: 3 }).success).toBe(false); // l'étage ne suffit plus
  expect(newSearchQuerySchema.safeParse({ ...base, emissionGes: 30 }).success).toBe(true);
  expect(newSearchQuerySchema.safeParse({ ...base, surfaceApprox: 55 }).success).toBe(true);
  const err = newSearchQuerySchema.safeParse(base);
  expect(!err.success && err.error.issues.some((i) => i.path[0] === 'surfaceApprox')).toBe(true);
});

test('fenêtre de lecture : [n − 0,5 ; n + 1,0[, bornes et même règle côté requête ADEME et côté scoring', () => {
  expect(readingWindow(148)).toEqual({ min: 147.5, max: 149 });
  expect(readingRangeClause('conso_5_usages_par_m2_ep', 148)).toBe('conso_5_usages_par_m2_ep:[147.499 TO 149}');
  expect(readingRangeClause('emission_ges_5_usages_par_m2', 32)).toBe('emission_ges_5_usages_par_m2:[31.499 TO 33}');
  // Cas réel : 148,9 / 32,1 pour une annonce 148 / 32 (troncature), autrefois hors fenêtre.
  expect(inReadingWindow(148.9, 148)).toBe(true);
  expect(inReadingWindow(32.1, 32)).toBe(true);
  expect(inReadingWindow(147.5, 148)).toBe(true); // borne basse incluse
  expect(inReadingWindow(148.99, 148)).toBe(true);
  expect(inReadingWindow(149, 148)).toBe(false); // borne haute exclue
  expect(inReadingWindow(147.4, 148)).toBe(false);
  // Cohérence : toute valeur que la clause ADEME laisserait passer est « confirmée » par le scoring, et inversement.
  // Sans émissions saisies, aucun recalcul : la règle « confirmée = dans la fenêtre de la requête » vaut telle quelle.
  const q = { ...BASE_QUERY, consoEpMin: 148, emissionGesMin: null };
  const m = /\[(-?[\d.]+) TO (-?[\d.]+)\}/.exec(readingRangeClause('x', 148))!;
  for (let v = 146; v <= 150.5; v = Math.round((v + 0.1) * 10) / 10) {
    const viaClause = v >= Number(m[1]) && v < Number(m[2]);
    const viaScoring = scoreCandidate(q, candidate({ consoEp: v, emissionGes: 32 })).confirmed.some((c) => c.key === 'conso');
    expect(viaScoring, `conso ${v}`).toBe(viaClause);
  }
});

test('surface en trois bandes : ≤ 2 % confirmée, 2 à 8 % « proche » (ni confirmée ni contredite), > 8 % contredite', () => {
  const q = { ...BASE_QUERY, surfaceMin: 100 * 0.85, surfaceMax: 100 * 1.15 }; // cible 100
  const statut = (surface: number) => {
    const s = scoreCandidate(q, candidate({ surfaceHabitable: surface }));
    return { crit: s.criteria.find((c) => c.key === 'surface')!, level: s.level };
  };
  expect(statut(102).crit.status).toBe('confirmed'); // 2 % pile
  expect(statut(102.1).crit).toMatchObject({ status: 'unverified', near: true });
  expect(statut(108).crit).toMatchObject({ status: 'unverified', near: true }); // 8 % pile
  expect(statut(108.1).crit.status).toBe('contradicted');
  expect(statut(92).crit).toMatchObject({ status: 'unverified', near: true }); // sens inverse
  expect(statut(91.9).crit.status).toBe('contradicted');
  expect(statut(105).crit.label).toBe('surface proche : 105 m² dans le DPE');
  // Surface réelle du cas Bien\'ici : 54,98 annoncés, 51,2 dans le DPE (6,9 %).
  const bien = scoreCandidate({ ...BASE_QUERY, surfaceMin: 54.98 * 0.85, surfaceMax: 54.98 * 1.15 }, candidate({ surfaceHabitable: 51.2 }));
  expect(bien.criteria.find((c) => c.key === 'surface')!.label).toBe('surface proche : 51,2 m² dans le DPE');
  // Niveaux : « proche » ne contredit pas (jamais « Peu probable » seul) et ne porte JAMAIS « Très probable » à lui seul.
  expect(statut(105).level).toBe('possible');
  expect(statut(102).level).toBe('tres_probable');
  expect(statut(110).level).toBe('peu_probable');
  // Avec une date confirmée, « Très probable » vient de la date, pas de la surface proche.
  const avecDate = scoreCandidate({ ...q, dateDpe: '2026-05-19' }, candidate({ surfaceHabitable: 105, dateVisiteDiagnostiqueur: '2026-05-19' }));
  expect(avecDate.level).toBe('tres_probable');
  expect(avecDate.confirmed.map((c) => c.key)).toEqual(['conso', 'ges', 'date']);
});

test('pré-classement avant le plafond BDNB de 25 clés : le vrai bien (date + surface proche) passe devant 60 lignes à surface exacte sans date', () => {
  const q: ScoringQuery = { ...BASE_QUERY, surfaceMin: 54.98 * 0.85, surfaceMax: 54.98 * 1.15, dateDpe: '2026-05-19' };
  // 60 lignes (ordre d'arrivée ADEME : d'abord) : surface à ±2 %, aucune date connue ; le vrai bien arrive EN DERNIER.
  const lignes = Array.from({ length: 60 }, (_, i) => ({ i, c: candidate({ surfaceHabitable: 54.98 + (i % 5) * 0.1 }) }));
  lignes.push({ i: 60, c: candidate({ surfaceHabitable: 51.2, dateEtablissementDpe: '2026-05-20', dateVisiteDiagnostiqueur: '2026-05-19' }) });
  const scored = lignes.map((l) => ({ i: l.i, s: scoreCandidate(q, l.c) }));
  const nouveau = [...scored].sort((a, b) => comparePreRank(a.s, b.s) || a.i - b.i).map((x) => x.i);
  expect(nouveau.indexOf(60)).toBe(0); // premier : conservé par le plafond de 25
  // Ancien tri (compareRelevance : surface la plus proche d'abord) : le vrai bien serait éliminé (rang ≥ 25).
  const ancien = [...scored].sort((a, b) => compareRelevance(a.s, b.s) || a.i - b.i).map((x) => x.i);
  expect(ancien.indexOf(60)).toBeGreaterThanOrEqual(25);
  // Poids : date 3 > surface ±2 % 2 > surface proche 1 ; conso et GES ne comptent pas.
  expect(evidenceWeight(scored[60].s)).toBe(4);
  expect(evidenceWeight(scored[0].s)).toBe(2);
  // Un candidat contredit passe toujours après un candidat non contredit, même mieux noté par ailleurs.
  const contredit = scoreCandidate(q, candidate({ surfaceHabitable: 54.98, dateEtablissementDpe: '2026-01-01' }));
  expect(comparePreRank(scored[0].s, contredit)).toBeLessThan(0);
});

// --- Année à deux sources (BDNB + DPE) : contredite seulement si TOUTES les sources disponibles la contredisent ---
test('année, deux sources : une seule source ; d\'accord ; en désaccord dont une proche ou confirmée ; période seule', () => {
  const q: ScoringQuery = { ...BASE_QUERY, anneeConstruction: 1950 };
  const a = (o: Partial<ScorableCandidate>) => {
    const s = scoreCandidate(q, candidate(o));
    return { crit: s.criteria.find((c) => c.key === 'annee')!, level: s.level };
  };
  // Une seule source : elle est nommée.
  expect(a({ bdnbAnneeConstruction: 1904 }).crit).toMatchObject({ status: 'contradicted', label: 'année différente : 1904 (BDNB)' });
  expect(a({ anneeConstructionAdeme: 1920 }).crit).toMatchObject({ status: 'contradicted', label: 'année différente : 1920 (DPE)' });
  // Deux sources d'accord (toutes deux contredisent) : les deux sont nommées ; « Possible » (année seule), jamais « Peu probable ».
  const deux = a({ bdnbAnneeConstruction: 1904, anneeConstructionAdeme: 1920 });
  expect(deux.crit).toMatchObject({ status: 'contradicted', label: 'année différente : 1904 (BDNB) et 1920 (DPE)' });
  expect(deux.level).toBe('possible');
  // Deux sources d'accord qui confirment.
  expect(a({ bdnbAnneeConstruction: 1950, anneeConstructionAdeme: 1951 }).crit).toMatchObject({ status: 'confirmed' });
  // Désaccord : l'une confirme (DPE 1950), l'autre contredit (BDNB 1904) → confirmée, pas contredite (« Très probable »).
  const conf = a({ bdnbAnneeConstruction: 1904, anneeConstructionAdeme: 1950 });
  expect(conf.crit.status).toBe('confirmed');
  expect(conf.level).toBe('tres_probable');
  // Désaccord dont une proche : non contredite, « proche », jamais « Très probable » à elle seule.
  const proche = a({ bdnbAnneeConstruction: 1904, anneeConstructionAdeme: 1953 });
  expect(proche.crit).toMatchObject({ status: 'unverified', near: true, label: 'année proche : 1953 (DPE)' });
  expect(proche.level).toBe('possible');
  expect(a({ bdnbAnneeConstruction: 1948, anneeConstructionAdeme: 1904 }).crit).toMatchObject({ status: 'unverified', near: true, label: 'année proche : 1948 (BDNB)' });
  // Période seule (inchangée) ; période DPE dans la bande + BDNB contredite : non contredite.
  expect(a({ periodeConstruction: 'avant 1948' }).crit).toMatchObject({ status: 'unverified', near: true, label: 'année proche : période du DPE avant 1948' });
  expect(a({ periodeConstruction: '1948-1974' }).crit).toMatchObject({ status: 'unverified' });
  expect(a({ periodeConstruction: '1948-1974', bdnbAnneeConstruction: 1904 }).crit.status).toBe('unverified');
  // Période contredite + BDNB contredite : les deux sont nommées.
  expect(a({ periodeConstruction: 'avant 1948', bdnbAnneeConstruction: 1900, anneeConstructionAdeme: null, }).crit.status).toBe('unverified'); // avant 1948 = 3 ans : « proche »
  expect(a({ periodeConstruction: '1975-1980', bdnbAnneeConstruction: 1904 }).crit).toMatchObject({ status: 'contradicted', label: 'année différente : 1904 (BDNB) et période du DPE 1975-1980' });
});

// --- Énergie finale (kWh/an) : confirmée à ±1, jamais contredite ---
test('énergie finale : 7415,4 contre 7415 confirmée (±1) ; écart > 1 → non vérifiée, jamais contredite', () => {
  const q: ScoringQuery = { ...BASE_QUERY, energieFinaleKwh: 7415 };
  const ok = scoreCandidate(q, candidate({ consoEfAdeme: 7415.4 }));
  expect(ok.confirmed.some((c) => c.key === 'energie')).toBe(true);
  const bord = scoreCandidate(q, candidate({ consoEfAdeme: 7416 }));
  expect(bord.confirmed.some((c) => c.key === 'energie')).toBe(true);
  const loin = scoreCandidate(q, candidate({ consoEfAdeme: 9000 }));
  expect(loin.confirmed.some((c) => c.key === 'energie')).toBe(false);
  expect(loin.contradicted.some((c) => c.key === 'energie')).toBe(false);
  const absent = scoreCandidate(q, candidate({ consoEfAdeme: null }));
  expect(absent.contradicted).toHaveLength(0);
  expect(absent.confirmed.some((c) => c.key === 'energie')).toBe(false);
});

test('énergie finale : jamais au-dessus d\'une surface contredite (pénalité d\'abord, poids ensuite)', () => {
  const q: ScoringQuery = { ...BASE_QUERY, surfaceMin: 50, surfaceMax: 60, energieFinaleKwh: 7415 };
  const surfaceKo = scoreCandidate(q, candidate({ surfaceHabitable: 30, consoEfAdeme: 7415 }));
  const surfaceNeutre = scoreCandidate(q, candidate({ surfaceHabitable: null, consoEfAdeme: null }));
  expect(surfaceKo.contradicted.some((c) => c.key === 'surface')).toBe(true);
  expect(surfaceKo.level).toBe('peu_probable');
  expect(comparePreRank(surfaceNeutre, surfaceKo)).toBeLessThan(0);
  expect(evidenceWeight(scoreCandidate(q, candidate({ surfaceHabitable: 55, consoEfAdeme: 7415 })))).toBeGreaterThan(
    evidenceWeight(scoreCandidate(q, candidate({ surfaceHabitable: 55, consoEfAdeme: null }))),
  );
});

// API /api/queries : l'énergie finale (kWh/an) est un entier entre 200 et 100 000 (aucune contrainte SQL derrière).
test('schéma API : énergie finale 200–100 000, décimales arrondies, sinon refusée', () => {
  const base = { consoEp: 148, emissionGes: 32, codesPostaux: ['13004'] };
  const ef = (v: unknown) => newSearchQuerySchema.safeParse({ ...base, energieFinaleKwh: v });
  expect(ef(7415).success).toBe(true);
  expect(ef('7415').success).toBe(true);
  expect(ef(200).success).toBe(true);
  expect(ef(100000).success).toBe(true);
  for (const bad of [199, 100001, 0, -300, 'abc', '7e3']) expect(ef(bad).success, String(bad)).toBe(false);
  // Décimales arrondies à l'entier (l'annonce affiche un entier) : « 7415,4 » → 7415, 7415.6 → 7416.
  for (const [saisie, attendu] of [['7415,4', 7415], [7415.4, 7415], [7415.6, 7416], ['7 415', 7415]] as const) {
    const r = ef(saisie);
    expect(r.success, String(saisie)).toBe(true);
    if (r.success) expect(r.data.energieFinaleKwh, String(saisie)).toBe(attendu);
  }
  expect(newSearchQuerySchema.safeParse(base).success).toBe(true); // facultative
});

// --- Nombre d'étages de l'immeuble (« 3e étage sur 4 » → 4) : BDNB à ±1 niveau confirmée ; au-delà non vérifiée ; contredit seulement si impossible ---
test.describe('critère nombre de niveaux de l’immeuble', () => {
  const q = (nbNiveaux: number | null, etageMin: number | null = null): ScoringQuery => ({ ...BASE_QUERY, nbNiveaux, etageMin });
  const status = (query: ScoringQuery, b: number | null) =>
    scoreCandidate(query, candidate({ bdnbNbNiveau: b })).criteria.find((c) => c.key === 'niveauxTotal')?.status;

  test('cas explicites : BDNB 2 niveaux ; annonce 3 et 1 confirmées, 6 non vérifiée, étage 4 contredite, BDNB absent non vérifié ; BDNB plus haute de 2 : non vérifiée', () => {
    const get = (query: ScoringQuery, b: number | null) => scoreCandidate(query, candidate({ bdnbNbNiveau: b })).criteria.find((c) => c.key === 'niveauxTotal')!;
    expect(get(q(3), 2)).toMatchObject({ status: 'confirmed', label: "Immeuble : 3 étages dans l'annonce, 2 niveaux dans la BDNB" });
    expect(get(q(1), 2)).toMatchObject({ status: 'confirmed', label: "Immeuble : 1 étage dans l'annonce, 2 niveaux dans la BDNB" });
    expect(get(q(6), 2)).toMatchObject({ status: 'unverified', label: "Immeuble : 6 étages dans l'annonce, 2 niveaux dans la BDNB (non comparable)" });
    expect(get(q(6, 4), 2)).toMatchObject({ status: 'contradicted', label: "Immeuble : 6 étages dans l'annonce, 2 niveaux dans la BDNB" });
    expect(get(q(25), null)).toMatchObject({ status: 'unverified', label: "Immeuble : 25 étages dans l'annonce, niveaux non renseignés dans la BDNB" });
    expect(get(q(2), 4)).toMatchObject({ status: 'unverified', label: "Immeuble : 2 étages dans l'annonce, 4 niveaux dans la BDNB (non comparable)" });
  });
  test('écart d\'un niveau : jamais contredit (annonce de 4 étages sans rez-de-chaussée = 5 niveaux BDNB)', () => {
    for (const b of [3, 4, 5]) expect(status(q(4, 1), b), `bdnb=${b}`).toBe('confirmed');
    for (const b of [5, 6, 7]) expect(status(q(6, 5), b), `bdnb=${b}`).toBe('confirmed');
  });
  test('écart de 2 ou plus, BDNB plus haute ou plus basse : non vérifié (jamais contredit pour cela)', () => {
    expect(status(q(4, 1), 6)).toBe('unverified');
    expect(status(q(6, 2), 12)).toBe('unverified');
    expect(status(q(6, 2), 4)).toBe('unverified');
    expect(status(q(6, null), 1)).toBe('unverified'); // sans étage connu, rien n'est impossible
  });
  test('BDNB bien plus haute : aucune contradiction, jamais « Peu probable » à cause du critère ; contredit seulement si impossible', () => {
    const base = scoreCandidate(BASE_QUERY, candidate({ bdnbNbNiveau: 8 }));
    const haute = scoreCandidate(q(4, 1), candidate({ bdnbNbNiveau: 8 }));
    expect(haute.criteria.find((c) => c.key === 'niveauxTotal')).toMatchObject({ status: 'unverified', discriminating: false });
    expect(haute.contradicted).toHaveLength(0);
    expect(haute.level).toBe(base.level); // même niveau que sans le critère
    expect(haute.level).not.toBe('peu_probable');
    expect(scoreCandidate(q(4, 1), candidate({ bdnbNbNiveau: 5 })).contradicted).toHaveLength(0);
    // Impossible : la BDNB est sous l'étage de l'annonce.
    expect(scoreCandidate(q(6, 5), candidate({ bdnbNbNiveau: 3 })).contradicted.map((c) => c.key)).toEqual(['niveauxTotal']);
  });
  test('contredit seulement si le BDNB donne moins de niveaux que l’étage annoncé', () => {
    expect(status(q(6, 5), 4)).toBe('contradicted');
    expect(status(q(6, 5), 5)).toBe('confirmed');
  });
  test('BDNB absent : non vérifié ; critère absent sans nombre de niveaux ; jamais discriminant', () => {
    expect(status(q(6, 5), null)).toBe('unverified');
    expect(status(q(null, 5), 6)).toBeUndefined();
    expect(scoreCandidate(q(6, 5), candidate({ bdnbNbNiveau: 6 })).criteria.find((c) => c.key === 'niveauxTotal')?.discriminating).toBe(false);
  });
  test('indépendant du plafond historique nbNiveauMax : les deux critères coexistent', () => {
    const s = scoreCandidate({ ...q(6, 5), nbNiveauMax: 4 }, candidate({ bdnbNbNiveau: 6 }));
    expect(s.criteria.find((c) => c.key === 'niveauxTotal')?.status).toBe('confirmed');
    expect(s.criteria.find((c) => c.key === 'niveaux')?.status).toBe('contradicted');
  });
  test('schéma API : 1 à 60, entier, facultatif', () => {
    const base = { consoEp: 148, emissionGes: 32, codesPostaux: ['13004'] };
    const ok = (v: unknown) => newSearchQuerySchema.safeParse({ ...base, nbNiveaux: v }).success;
    expect(ok(6)).toBe(true);
    expect(ok(undefined)).toBe(true);
    expect(ok(0)).toBe(false);
    expect(ok(61)).toBe(false);
    expect(ok(2.5)).toBe(false);
  });
});

// --- DPE d'immeuble entier : surface non comparable, plafond « Possible » sans date confirmée ---
test.describe('DPE d’immeuble', () => {
  const Q: ScoringQuery = { ...BASE_QUERY, surfaceMin: 54, surfaceMax: 56, anneeConstruction: 1950 };
  const imm = (o: Partial<ScorableCandidate> = {}) => candidate({ surfaceHabitable: 480, ademePortee: 'immeuble', anneeConstructionAdeme: 1950, ...o });
  const surf = (s: ReturnType<typeof scoreCandidate>) => s.criteria.find((c) => c.key === 'surface')!;

  test('la surface de l’immeuble n’est ni confirmée ni contredite : « DPE de l’immeuble entier (480 m²) », non vérifiée', () => {
    const s = scoreCandidate(Q, imm());
    expect(surf(s)).toMatchObject({ status: 'unverified', label: "Surface : DPE de l'immeuble entier (480 m²), non comparable" });
    expect(s.contradicted).toHaveLength(0);
    expect(s.surfaceGap).toBeNull();
    // Même surface (480) sur un logement : contredite (comportement inchangé).
    expect(surf(scoreCandidate(Q, candidate({ surfaceHabitable: 480, ademePortee: 'logement', anneeConstructionAdeme: 1950 }))).status).toBe('contradicted');
    expect(surf(scoreCandidate(Q, candidate({ surfaceHabitable: 480, anneeConstructionAdeme: 1950 }))).status).toBe('contradicted'); // anciens candidats : null
  });
  test('surface de l’immeuble inconnue : libellé sans m²', () => {
    expect(surf(scoreCandidate(Q, imm({ surfaceHabitable: null }))).label).toBe("Surface : DPE de l'immeuble entier, non comparable");
  });
  test('plafonné à « Possible » sans date confirmée, même avec une année confirmée (le logement équivalent est « Très probable »)', () => {
    expect(scoreCandidate(Q, candidate({ surfaceHabitable: 55, ademePortee: 'logement', anneeConstructionAdeme: 1950 })).level).toBe('tres_probable');
    expect(scoreCandidate(Q, imm()).level).toBe('possible');
  });
  test('étage : « non comparable (DPE d’immeuble) », jamais « différent » ni « absent » ; un « 0 » dans les données ne change rien (score identique)', () => {
    const q = { ...Q, etageMin: 5 };
    const avec0 = scoreCandidate(q, imm({ etageAdeme: 0 }));
    const sans = scoreCandidate(q, imm({ etageAdeme: null }));
    const attendu = { status: 'non_comparable', label: "Étage : non comparable (DPE d'immeuble)" };
    expect(avec0.etage).toEqual(attendu);
    expect(sans.etage).toEqual(attendu);
    expect(avec0).toEqual(sans); // niveau, critères, écart, tout est identique
    // Le même « 0 » sur un logement reste « non comparable » (0 = valeur par défaut du DPE).
    expect(scoreCandidate(q, candidate({ etageAdeme: 0, ademePortee: 'logement' })).etage!.status).toBe('non_comparable');
    // L'étage n'a jamais pesé dans le score : même niveau et mêmes critères avec ou sans étage saisi.
    expect(scoreCandidate(Q, imm({ etageAdeme: 0 })).level).toBe(avec0.level);
    expect(scoreCandidate({ ...Q, etageMin: null }, imm({ etageAdeme: 0 })).etage!.status).toBe('not_entered');
  });
  test('classement : à contradictions égales, un DPE d’immeuble passe après les logements (même avec plus de critères confirmés)', () => {
    const qd = { ...Q, dateDpe: '2026-05-19' };
    const logement = scoreCandidate(qd, candidate({ surfaceHabitable: 55, ademePortee: 'logement' })); // 1 confirmé (surface)
    const immeuble = scoreCandidate(qd, imm({ dateEtablissementDpe: '2026-05-19' })); // date + année confirmées
    expect(immeuble.confirmed.length).toBeGreaterThan(logement.confirmed.length);
    expect(compareRelevance(logement, immeuble)).toBeLessThan(0);
    expect(compareRelevance(immeuble, logement)).toBeGreaterThan(0);
    expect(comparePreRank(logement, immeuble)).toBeLessThan(0);
    // Une contradiction passe toujours avant la règle immeuble : un logement contredit reste après un immeuble non contredit.
    const contredit = scoreCandidate(qd, candidate({ surfaceHabitable: 90, ademePortee: 'logement' }));
    expect(compareRelevance(immeuble, contredit)).toBeLessThan(0);
  });
  test('règle d’unicité : les DPE d’immeuble ne sont ni comptés ni rétrogradés', () => {
    const q2 = { ...BASE_QUERY, surfaceMin: 51, surfaceMax: 69, anneeConstruction: 1950, dateDpe: '2026-05-19' };
    const mk = (i: number, portee: 'logement' | 'immeuble'): ScoredCandidate => {
      const c = candidate({ surfaceHabitable: portee === 'immeuble' ? 480 : 60 + i * 0.1, ademePortee: portee, anneeConstructionAdeme: 1950, dateEtablissementDpe: '2026-05-19' });
      return { id: `c${i}`, identifiantBan: `k${i}`, adresse: `a${i}`, latitude: 43 + i / 1e4, longitude: 5, ...c, ...scoreCandidate(q2, c) } as unknown as ScoredCandidate;
    };
    // 3 logements + 2 immeubles tous « Très probable » (date confirmée) : seuil de 3 non dépassé, rien n'est rétrogradé.
    const groups = rankGroups(groupCandidates([mk(0, 'logement'), mk(1, 'logement'), mk(2, 'logement'), mk(3, 'immeuble'), mk(4, 'immeuble')]));
    expect(groups.map((g) => g.primary.id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']); // immeubles en dernier
    const r = applyUniquenessRule(groups);
    expect(r.demoted).toBe(false);
    expect(r.groups.every((g) => g.primary.level === 'tres_probable')).toBe(true);
    // 4 logements : règle déclenchée ; les immeubles restent « Très probable » (hors règle).
    const r4 = applyUniquenessRule(rankGroups(groupCandidates([0, 1, 2, 3].map((i) => mk(i, 'logement')).concat([mk(8, 'immeuble')]))));
    expect(r4.demoted).toBe(true);
    expect(r4.groups.filter((g) => !g.primary.immeuble).every((g) => g.primary.level === 'possible')).toBe(true);
    expect(r4.groups.find((g) => g.primary.immeuble)!.primary.level).toBe('tres_probable');
  });
  test('date confirmée : le plafond est levé ; date contredite : « Peu probable »', () => {
    const qd = { ...Q, dateDpe: '2026-05-19' };
    expect(scoreCandidate(qd, imm({ dateEtablissementDpe: '2026-05-19' })).level).toBe('tres_probable');
    expect(scoreCandidate(qd, imm({ dateEtablissementDpe: '2025-01-02' })).level).toBe('peu_probable');
  });
});

test('étage différent : libellé neutre qui cite les deux sources, jamais une contradiction, même niveau', () => {
  const q = { ...BASE_QUERY, etageMin: 5 };
  const different = scoreCandidate(q, candidate({ etageAdeme: 3 }));
  expect(different.etage!.label).toBe("Étage : 5 dans l'annonce, 3 dans le DPE, souvent peu fiable");
  expect(different.etage!.label).not.toMatch(/diff[ée]rent|contredit/i);
  expect(different.contradicted).toHaveLength(0);
  for (const other of [scoreCandidate(q, candidate({ etageAdeme: 5 })), scoreCandidate(q, candidate({ etageAdeme: null })), scoreCandidate(BASE_QUERY, candidate({ etageAdeme: 3 }))]) {
    expect(other.level).toBe(different.level);
  }
});

test('départage final déterministe : DPE le plus récent, puis numéro ADEME ; indépendant de l’ordre d’arrivée', () => {
  const sc = (over: Partial<ScorableCandidate>) => ({ ...candidate(over), ...scoreCandidate(BASE_QUERY, candidate(over)) }) as ScoredCandidate & { adresse: string };
  const mk = (adresse: string, dateEtablissementDpe: string | null, ademeNumero: string, surfaceHabitable: number | null = null) =>
    ({ ...sc({ dateEtablissementDpe, ademeNumero, surfaceHabitable }), adresse, identifiantBan: adresse, latitude: null, longitude: null }) as unknown as ScoredCandidate;
  const velten = mk('7 Velten', '2022-02-08', '2213E0254634E');
  const chartreux = mk('170 Chartreux', '2023-10-27', '2313E3661324T');
  const chave = mk('301 Chave', '2026-10-01', '2613E2507225L');
  const sansDate = mk('Sans date', null, '1000E0000000A');
  const memeDateB = mk('Même date B', '2026-10-01', '2613E9999999B');
  const noms = (cs: ScoredCandidate[]) => cs.map((c) => c.adresse);
  const permutations = <T,>(a: T[]): T[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
  const tous = [velten, chartreux, chave, sansDate, memeDateB];
  const attendu = ['301 Chave', 'Même date B', '170 Chartreux', '7 Velten', 'Sans date'];
  for (const p of permutations(tous)) {
    const ordre = rankGroups(groupCandidates(p)).map((g) => g.primary);
    expect(noms(ordre)).toEqual(attendu);
  }
});

test('départage : l’écart de surface passe avant la date du DPE', () => {
  const q: ScoringQuery = { ...BASE_QUERY, surfaceMin: 50 * 0.85, surfaceMax: 50 * 1.15 };
  const mk = (adresse: string, date: string, surfaceHabitable: number) => {
    const c = candidate({ dateEtablissementDpe: date, ademeNumero: adresse, surfaceHabitable });
    return { ...c, ...scoreCandidate(q, c), adresse, identifiantBan: adresse, latitude: null, longitude: null } as unknown as ScoredCandidate;
  };
  const proche = mk('proche mais ancien', '2020-01-01', 50.2);
  const recent = mk('récent mais plus loin', '2026-10-01', 52.5);
  expect(rankGroups(groupCandidates([recent, proche])).map((g) => g.primary.adresse)).toEqual(['proche mais ancien', 'récent mais plus loin']);
});
