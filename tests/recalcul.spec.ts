import { test, expect } from '@playwright/test';
import { consosAutresCoefficients, correspondApresRecalcul, fenetreRecalcul, type LigneEnergie } from '../lib/energie-primaire';
import { searchDpeDetailed, type RawAdemeLine } from '../lib/ademe';
import { compareRelevance, NIVEAU_MAX_CONSO_RECALCULEE, scoreCandidate, type ScorableCandidate, type ScoredCandidate, type ScoringQuery } from '../lib/scoring';
import { applyUniquenessRule, groupCandidates, rankGroups } from '../lib/group';

// Recalcul de la consommation primaire et recherche élargie. Valeurs entièrement synthétiques.

/** Logement de 50 m², 5 000 kWh/an d'électricité, plus `autre` kWh/an d'une autre énergie, calculé avec `coefficient`. */
function ligne(coefficient: number, autre = 0): LigneEnergie & { conso_5_usages_par_m2_ep: number } {
  const elec = 5000;
  const primaire = autre + coefficient * elec;
  return {
    conso_5_usages_par_m2_ep: Math.round((primaire / 50) * 10) / 10,
    conso_5_usages_ep: primaire,
    conso_5_usages_ef: elec + autre,
    type_energie_n1: 'Électricité',
    conso_5_usages_ef_energie_n1: elec,
    type_energie_n2: autre ? 'Gaz naturel' : null,
    conso_5_usages_ef_energie_n2: autre || null,
  };
}

for (const [stocke, attendus] of [
  [2.3, [190, 170]],
  [1.9, [230, 170]],
  [1.7, [230, 190]],
] as const) {
  test(`ligne calculée avec ${stocke} : retrouvée avec chacun des deux autres coefficients`, () => {
    expect(consosAutresCoefficients(ligne(stocke))).toEqual(attendus);
    for (const n of attendus) expect(correspondApresRecalcul(ligne(stocke), n)).toBe(true);
    expect(correspondApresRecalcul(ligne(stocke), 200)).toBe(false);
    for (const n of attendus) {
      const { min, max } = fenetreRecalcul(n);
      expect(ligne(stocke).conso_5_usages_par_m2_ep).toBeGreaterThanOrEqual(min);
      expect(ligne(stocke).conso_5_usages_par_m2_ep).toBeLessThan(max);
    }
  });
}

test('énergies mélangées : seule l’électricité change avec le coefficient', () => {
  expect(consosAutresCoefficients(ligne(1.9, 5000))).toEqual([330, 270]);
});

test('ligne non recalculable : coefficient non reconnu, sans électricité ou champs absents', () => {
  expect(consosAutresCoefficients(ligne(1.2))).toEqual([]);
  expect(consosAutresCoefficients({ ...ligne(1.9), type_energie_n1: 'Gaz naturel' })).toEqual([]);
  expect(consosAutresCoefficients({ conso_5_usages_par_m2_ep: 190 })).toEqual([]);
});

const requete = (o: Partial<ScoringQuery> = {}): ScoringQuery => ({
  consoEpMin: 230, emissionGesMin: 7, surfaceMin: 42.5, surfaceMax: 57.5, etageMin: null, dateDpe: null,
  anneeConstruction: null, nbNiveauMax: null, nbLotsMin: null, nbLotsMax: null, ...o,
});
const candidat = (o: Partial<ScorableCandidate> = {}): ScorableCandidate => ({
  consoEp: 190, emissionGes: 7, surfaceHabitable: 50, dateEtablissementDpe: '2026-03-01', dateVisiteDiagnostiqueur: null,
  dateReceptionDpe: null, etageAdeme: null, anneeConstructionAdeme: null, periodeConstruction: null,
  bdnbAnneeConstruction: null, bdnbNbNiveau: null, bdnbNbLots: null, ...o,
});

test('une valeur recalculée compte comme confirmée, jusqu’au plafond ; la valeur directe passe devant à égalité', () => {
  const recalculee = scoreCandidate(requete(), candidat());
  const directe = scoreCandidate(requete(), candidat({ consoEp: 230 }));
  expect(recalculee.consoRecalculee).toBe(true);
  expect(directe.consoRecalculee).toBe(false);
  expect(recalculee.confirmed.map((c) => c.key)).toContain('conso');
  expect(NIVEAU_MAX_CONSO_RECALCULEE).toBe('possible');
  expect(recalculee.level).toBe('possible');
  expect(directe.level).toBe('tres_probable');
  expect(compareRelevance(directe, recalculee)).toBeLessThan(0);
});

/** Une adresse par candidat ; `consoEp` 230 : directe ; 190 : recalculée. */
function adresses(consos: number[]): ScoredCandidate[] {
  return consos.map((consoEp, i) => ({
    ...candidat({ consoEp }), id: `c${i}`, identifiantBan: `k${i}`, adresse: `a${i}`, latitude: 45 + i / 1000, longitude: 5,
    ...scoreCandidate(requete(), candidat({ consoEp })),
  }) as unknown as ScoredCandidate);
}
const unicite = (l: ScoredCandidate[]) => applyUniquenessRule(rankGroups(groupCandidates(l)));
const niveaux = (r: ReturnType<typeof unicite>, recalculee: boolean) => r.groups.filter((g) => g.primary.consoRecalculee === recalculee).map((g) => g.primary.level);

test('unicité : les résultats recalculés ne comptent pas, les correspondances directes restent « Très probable »', () => {
  const r = unicite(adresses([230, 230, 230, 190, 190, 190, 190, 190]));
  expect(r.demoted).toBe(false);
  expect(niveaux(r, false)).toEqual(Array(3).fill('tres_probable'));
  expect(niveaux(r, true)).toEqual(Array(5).fill('possible'));
});

test('unicité : plus de 3 correspondances directes « Très probable » passent « Possible »', () => {
  const r = unicite(adresses([230, 230, 230, 230, 190]));
  expect(r.demoted).toBe(true);
  expect(niveaux(r, false)).toEqual(Array(4).fill('possible'));
});

test('unicité : même sans plafond, un résultat recalculé n’est ni compté ni rétrogradé', () => {
  const sansPlafond = adresses([230, 230, 230, 190, 190]).map((c) => ({ ...c, level: 'tres_probable' as const }));
  const r = unicite(sansPlafond);
  expect(r.demoted).toBe(false);
  const quatre = unicite(adresses([230, 230, 230, 230, 190]).map((c) => ({ ...c, level: 'tres_probable' as const })));
  expect(niveaux(quatre, true)).toEqual(['tres_probable']);
});

test('sans émissions saisies, rien n’est tenu pour recalculé', () => {
  const s = scoreCandidate(requete({ emissionGesMin: null }), candidat());
  expect(s.consoRecalculee).toBe(false);
  expect(s.unverified.map((c) => c.key)).toContain('conso');
});

const brute = (o: Partial<RawAdemeLine>): RawAdemeLine => ({
  numero_dpe: 'SYN', code_insee_ban: '13204', code_postal_ban: '13004', etiquette_dpe: 'D', etiquette_ges: 'B',
  conso_5_usages_par_m2_ep: 230, emission_ges_5_usages_par_m2: 7, type_batiment: 'appartement', surface_habitable_logement: 50, ...o,
});

/** Faux ADEME : la requête de recalcul se reconnaît à son champ `select` (énergie primaire totale). */
async function avecAdeme<T>(directes: RawAdemeLine[], larges: RawAdemeLine[] | 'panne', run: () => Promise<T>) {
  const vrai = globalThis.fetch;
  const urls: URL[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    const large = (url.searchParams.get('select') ?? '').split(',').includes('conso_5_usages_ep');
    if (large && larges === 'panne') return new Response('panne', { status: 500 });
    const results = large ? larges : directes;
    return new Response(JSON.stringify({ total: results.length, results }), { status: 200 });
  }) as typeof fetch;
  try {
    return { resultat: await run(), urls };
  } finally {
    globalThis.fetch = vrai;
  }
}

const recherche = { codesPostaux: ['13004'], consoEp: 230, emissionGes: 7, surfaceMin: 42.5, surfaceMax: 57.5 };
const recalculable = brute({ ...ligne(1.9), numero_dpe: 'RECALC', type_batiment: 'appartement' });

test('avec émissions : seconde lecture élargie, surface filtrée à la source, sans filtre de date', async () => {
  const { resultat, urls } = await avecAdeme([brute({ numero_dpe: 'DIRECT' })], [recalculable, brute({ numero_dpe: 'DIRECT' }), brute({ numero_dpe: 'AUTRE', conso_5_usages_par_m2_ep: 200 })], () => searchDpeDetailed(recherche));
  expect(resultat.matches.map((m) => m.numeroDpe)).toEqual(['DIRECT', 'RECALC']);
  expect(urls).toHaveLength(2);
  const qs = urls.map((u) => u.searchParams.get('qs')!).find((q) => q.includes('surface_habitable_logement'))!;
  expect(qs).toContain('surface_habitable_logement:[42.5 TO 57.5]');
  expect(qs).toContain('emission_ges_5_usages_par_m2');
  expect(qs).not.toContain('date_etablissement_dpe');
});

test('sans émissions : une seule lecture, aucun recalcul', async () => {
  const { resultat, urls } = await avecAdeme([], [recalculable], () => searchDpeDetailed({ ...recherche, emissionGes: undefined }));
  expect(urls).toHaveLength(1);
  expect(resultat.matches).toEqual([]);
});

test('la lecture élargie échoue : les résultats directs restent', async () => {
  const { resultat } = await avecAdeme([brute({ numero_dpe: 'DIRECT' })], 'panne', () => searchDpeDetailed(recherche));
  expect(resultat.matches.map((m) => m.numeroDpe)).toEqual(['DIRECT']);
});

test('liste tronquée : le total annoncé n’additionne pas les deux lectures', async () => {
  const lignes = Array.from({ length: 3 }, (_, i) => brute({ numero_dpe: `D${i}` }));
  const { resultat } = await avecAdeme(lignes, lignes, () => searchDpeDetailed({ ...recherche, maxRows: 2 }));
  expect(resultat.truncated).toBe(true);
  expect(resultat.total).toBe(3);
});

test('maison enregistrée comme appartement ou immeuble : gardée par la recherche élargie, immeubles filtrés sur leur surface totale', async () => {
  const lignes = [
    brute({ numero_dpe: 'APPART' }),
    brute({ numero_dpe: 'IMMEUBLE_PETIT', type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 52 }),
    brute({ numero_dpe: 'IMMEUBLE_GRAND', type_batiment: 'immeuble', surface_habitable_logement: undefined, surface_habitable_immeuble: 900 }),
  ];
  const elargie = await avecAdeme(lignes, [], () => searchDpeDetailed({ ...recherche, typeBien: null, immeublesFiltresParSurface: true }));
  expect(elargie.resultat.matches.map((m) => m.numeroDpe)).toEqual(['APPART', 'IMMEUBLE_PETIT']);
  for (const u of elargie.urls) expect(u.searchParams.get('qs')).not.toContain('type_batiment:maison');
  // « Peu importe » inchangé : l'immeuble n'est pas filtré par la surface.
  const peuImporte = await avecAdeme(lignes, [], () => searchDpeDetailed({ ...recherche, typeBien: null }));
  expect(peuImporte.resultat.matches).toHaveLength(3);
});
