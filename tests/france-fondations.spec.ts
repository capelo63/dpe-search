import { test, expect } from '@playwright/test';
import { communesForPostalCode, inseeCodesForPostalCode, isKnownPostalCode, postalCodeLabel, searchCommunes } from '../lib/communes';
import { communeLabel, normalizeSearch } from '../lib/communes-text';
import { allMarseille, MARSEILLE_CODES_POSTAUX } from '../lib/arrondissements';
import { AdemeHttpError, MAX_ADEME_ROWS, searchDpeBySignature, searchDpeDetailed, typeClause, type RawAdemeLine } from '../lib/ademe';
import { setBdnbReserver, enrichBuilding, enrichBuildingsDetailed, inseeFromIdentifiantBan, pickBuilding, clearBdnbCache, type RawBdnbLine } from '../lib/bdnb';
import { planEnrichment } from '../lib/enrich-plan';
import { newSearchQuerySchema, MAX_CODES_POSTAUX } from '../types/dpe';
import { initialMapCenter } from '../lib/map-center';
import type { Candidate } from '../types/dpe';

// Fondations « France entière » : table des codes postaux, schéma, requête ADEME (code postal, repli INSEE, pagination,
// type de bien), BDNB (INSEE du préfixe de la clé, bâtiment résidentiel), centre de carte. Aucun appel réseau : fetch est simulé.

// --- Table codes postaux / communes -----------------------------------------------------------------------------------

test.beforeEach(() => setBdnbReserver(async () => ({ ok: true }))); // plafond global testé dans quotas.spec.ts

test('table : Paris, Lyon et Marseille gardent les INSEE d’arrondissement et un libellé « Ville Ne »', () => {
  expect(communesForPostalCode('75015')).toEqual([expect.objectContaining({ insee: '75115', label: 'Paris 15e' })]);
  expect(communesForPostalCode('75001')[0]).toMatchObject({ insee: '75101', label: 'Paris 1er' });
  expect(communesForPostalCode('69003')).toEqual([expect.objectContaining({ insee: '69383', label: 'Lyon 3e' })]);
  expect(communesForPostalCode('69001')[0]).toMatchObject({ insee: '69381', label: 'Lyon 1er' });
  expect(communesForPostalCode('13004')).toEqual([expect.objectContaining({ insee: '13204', label: 'Marseille 4e' })]);
  expect(communesForPostalCode('13001')[0]).toMatchObject({ insee: '13201', label: 'Marseille 1er' });
});

test('table : tous les arrondissements (75101-75120, 69381-69389, 13201-13216) sont présents, jamais l’INSEE global', () => {
  const inseeOf = (cps: string[]) => cps.flatMap(inseeCodesForPostalCode);
  const paris = Array.from({ length: 20 }, (_, i) => `750${String(i + 1).padStart(2, '0')}`);
  expect(inseeOf(paris).sort()).toEqual(Array.from({ length: 20 }, (_, i) => String(75101 + i)));
  expect(inseeOf(['69001', '69002', '69003', '69004', '69005', '69006', '69007', '69008', '69009']).sort()).toEqual(Array.from({ length: 9 }, (_, i) => String(69381 + i)));
  expect(inseeOf(MARSEILLE_CODES_POSTAUX).sort()).toEqual(Array.from({ length: 16 }, (_, i) => String(13201 + i)));
  for (const global of ['75056', '69123', '13055']) {
    for (const cp of [...paris, '69001', '13001']) expect(inseeCodesForPostalCode(cp)).not.toContain(global);
  }
});

test('table : un code postal multi-communes liste toutes ses communes (77700, 46100)', () => {
  const cs = communesForPostalCode('77700');
  expect(cs.map((c) => c.insee).sort()).toEqual(['77018', '77111', '77132', '77268', '77449']);
  expect(cs.map((c) => c.label)).toEqual(expect.arrayContaining(['Serris', 'Chessy', 'Coupvray', 'Magny-le-Hongre', 'Bailly-Romainvilliers']));
  const figeac = communesForPostalCode('46100');
  expect(figeac.length).toBeGreaterThan(10);
  expect(figeac).toEqual(expect.arrayContaining([expect.objectContaining({ insee: '46102', label: 'Figeac' })]));
  expect(inseeCodesForPostalCode('77700')).toHaveLength(5);
  expect(postalCodeLabel('77700')).toMatch(/ et 4 autres communes$/);
  expect(postalCodeLabel('75015')).toBe('Paris 15e');
  expect(postalCodeLabel('00000')).toBe('00000');
});

test('table : dédoublonnée sur INSEE + code postal ; codes inconnus', () => {
  for (const cp of ['01400', '46100', '77700', '75015']) {
    const keys = communesForPostalCode(cp).map((c) => `${c.insee}|${c.codePostal}`);
    expect(new Set(keys).size).toBe(keys.length);
  }
  expect(isKnownPostalCode('46100')).toBe(true);
  expect(isKnownPostalCode('99999')).toBe(false);
  expect(isKnownPostalCode('1300')).toBe(false);
});

test('libellés : Saint(e), élisions, particules, arrondissements ; normalisation de recherche', () => {
  expect(communeLabel('46266', 'ST FELIX')).toBe('Saint-Felix');
  expect(communeLabel('01120', 'STE CROIX')).toBe('Sainte-Croix');
  expect(communeLabel('01001', 'L ABERGEMENT CLEMENCIAT')).toBe("L'Abergement Clemenciat");
  expect(communeLabel('46175', 'LISSAC ET MOURET')).toBe('Lissac et Mouret');
  expect(communeLabel('75115', 'PARIS 15')).toBe('Paris 15e');
  expect(normalizeSearch('Saint-Étienne')).toBe('saint etienne');
  expect(normalizeSearch('ST ETIENNE')).toBe('saint etienne');
  expect(normalizeSearch("L'Haÿ-les-Roses")).toBe('l hay les roses');
  expect(normalizeSearch('STE  Foy')).toBe('sainte foy');
});

test('recherche de communes : par code postal et par nom (accents, tirets, st / saint indifférents)', () => {
  expect(searchCommunes('7501').map((c) => c.codePostal)).toEqual(expect.arrayContaining(['75010', '75011']));
  expect(searchCommunes('7')).toEqual([]);
  expect(searchCommunes('figeac')[0]).toMatchObject({ codePostal: '46100', insee: '46102' });
  const a = searchCommunes('st etienne', 50).map((c) => `${c.insee}|${c.codePostal}`);
  const b = searchCommunes('Saint-Étienne', 50).map((c) => `${c.insee}|${c.codePostal}`);
  expect(a.length).toBeGreaterThan(0);
  expect(a).toEqual(b);
  expect(searchCommunes('marseille 4')[0]).toMatchObject({ insee: '13204' });
  expect(searchCommunes('zzzzzz')).toEqual([]);
});

// --- Schéma ----------------------------------------------------------------------------------------------------------

const base = { consoEp: 150, emissionGes: 30 };

test('schéma : codes postaux quelconques, 5 au plus (hors ancien parcours Marseille), type de bien facultatif', () => {
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['75015'] }).success).toBe(true);
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['75015', '69003', '33000', '31000', '46100'] }).success).toBe(true);
  const six = newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['75015', '69003', '33000', '31000', '46100', '77700'] });
  expect(six.success).toBe(false);
  expect(MAX_CODES_POSTAUX).toBe(5);
  // L'ancien parcours (jusqu'à 16 arrondissements) et « tout Marseille » restent acceptés.
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: MARSEILLE_CODES_POSTAUX }).success).toBe(true);
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: [], chercherToutMarseille: true }).success).toBe(true);
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: [] }).success).toBe(false);
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['1300'] }).success).toBe(false);
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['75015', '75015'] }).success).toBe(false);
  expect(allMarseille(['13004', '13005'])).toBe(true);
  expect(allMarseille(['13004', '75015'])).toBe(false);
  // Type de bien.
  const parse = (extra: object) => newSearchQuerySchema.parse({ ...base, codesPostaux: ['13004'], ...extra });
  expect(parse({}).typeBien).toBeNull(); // anciennes recherches : peu importe
  expect(parse({ typeBien: null }).typeBien).toBeNull();
  expect(parse({ typeBien: 'maison' }).typeBien).toBe('maison');
  expect(parse({ typeBien: 'appartement' }).typeBien).toBe('appartement');
  expect(newSearchQuerySchema.safeParse({ ...base, codesPostaux: ['13004'], typeBien: 'villa' }).success).toBe(false);
});

// --- ADEME : code postal, repli INSEE, pagination, type de bien -------------------------------------------------------

const line = (i: number, over: Partial<RawAdemeLine> = {}): RawAdemeLine => ({
  numero_dpe: `D${i}`, identifiant_ban: `77449_${i}_00001`, adresse_ban: `${i} rue x`, code_postal_ban: '77700', code_insee_ban: '77449',
  etiquette_dpe: 'D', etiquette_ges: 'C', conso_5_usages_par_m2_ep: 148, emission_ges_5_usages_par_m2: 32, surface_habitable_logement: 90, type_batiment: 'maison', ...over,
});

async function withFetch<T>(handler: (url: URL) => Response | Promise<Response>, run: () => Promise<T>): Promise<{ result: T; urls: URL[] }> {
  const realFetch = globalThis.fetch;
  const urls: URL[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    return handler(url);
  }) as typeof fetch;
  try {
    return { result: await run(), urls };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const json = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('ADEME : filtre principal sur code_postal_ban (un OR par code postal), jamais sur l’INSEE', async () => {
  const { urls, result } = await withFetch(() => json({ total: 1, results: [line(1)] }), () => searchDpeDetailed({ codesPostaux: ['77700', '75015'], consoEp: 148, emissionGes: 32 }));
  expect(urls).toHaveLength(2); // lecture directe, puis consommations à recalculer
  const qs = urls[0].searchParams.get('qs') ?? '';
  expect(qs).toContain('(code_postal_ban:77700 OR code_postal_ban:75015)');
  expect(qs).not.toContain('code_insee_ban');
  expect(qs).not.toContain('type_batiment');
  expect(result.usedInseeFallback).toBe(false);
  expect(result.matches).toHaveLength(1);
});

test('ADEME : « tout Marseille » interroge les 16 codes postaux', async () => {
  const { urls } = await withFetch(() => json({ total: 0, results: [] }), () => searchDpeDetailed({ codesPostaux: [], chercherToutMarseille: true, consoEp: 172, emissionGes: 26 }));
  const qs = urls[0].searchParams.get('qs') ?? '';
  for (const cp of MARSEILLE_CODES_POSTAUX) expect(qs).toContain(`code_postal_ban:${cp}`);
});

test('ADEME : pare-feu 403 sur code_postal_ban → repli sur code_insee_ban (communes de la table), lignes d’autres codes postaux écartées', async () => {
  const { urls, result } = await withFetch(
    (url) => {
      const qs = url.searchParams.get('qs') ?? '';
      if (qs.includes('code_postal_ban')) return json('Forbidden', 403);
      return json({ total: 3, results: [line(1), line(2, { code_postal_ban: '77711', code_insee_ban: '77111' }), line(3, { code_postal_ban: null })] });
    },
    () => searchDpeDetailed({ codesPostaux: ['77700'], consoEp: 148, emissionGes: 32 })
  );
  expect(urls).toHaveLength(4); // deux lectures sur code_postal_ban, puis les deux sur code_insee_ban
  expect(urls[3].searchParams.get('qs')).toContain('code_insee_ban:');
  const qs2 = urls[2].searchParams.get('qs') ?? '';
  expect(qs2).not.toContain('code_postal_ban');
  for (const insee of ['77018', '77111', '77132', '77268', '77449']) expect(qs2).toContain(`code_insee_ban:${insee}`);
  expect(result.usedInseeFallback).toBe(true);
  // 77711 n'est pas le code demandé : écarté ; une ligne sans code postal est gardée.
  expect(result.matches.map((m) => m.numeroDpe)).toEqual(['D1', 'D3']);
});

test('ADEME : un autre échec que 403 n’est pas un repli (erreur remontée), code postal inconnu au repli : erreur claire', async () => {
  await expect(withFetch(() => json('boom', 500), () => searchDpeDetailed({ codesPostaux: ['77700'], consoEp: 148, emissionGes: 32 }))).rejects.toThrow(/ADEME 500/);
  await expect(withFetch(() => json('Forbidden', 403), () => searchDpeDetailed({ codesPostaux: ['99999'], consoEp: 148, emissionGes: 32 }))).rejects.toThrow(/Code postal inconnu/);
  const err = new AdemeHttpError(403, 'x');
  expect(err.status).toBe(403);
});

test('ADEME : filtre de type de bien — maison sans immeuble ; appartement avec immeuble ; absent = aucun filtre', async () => {
  expect(typeClause('maison')).toBe('type_batiment:maison');
  expect(typeClause('appartement')).toBe('(type_batiment:appartement OR type_batiment:immeuble)');
  expect(typeClause(null)).toBeNull();
  expect(typeClause(undefined)).toBeNull();
  const run = (typeBien?: 'maison' | 'appartement' | null) => withFetch(() => json({ total: 0, results: [] }), () => searchDpeDetailed({ codesPostaux: ['77700'], consoEp: 148, emissionGes: 32, typeBien }));
  const maison = (await run('maison')).urls[0].searchParams.get('qs') ?? '';
  expect(maison).toContain('AND type_batiment:maison');
  expect(maison).not.toContain('immeuble');
  const appart = (await run('appartement')).urls[0].searchParams.get('qs') ?? '';
  expect(appart).toContain('AND (type_batiment:appartement OR type_batiment:immeuble)');
  expect((await run(null)).urls[0].searchParams.get('qs')).not.toContain('type_batiment');
  expect((await run()).urls[0].searchParams.get('qs')).not.toContain('type_batiment');
});

test('ADEME : pagination par next au-delà de 2 000 lignes — toutes les pages lues sous le plafond', async () => {
  const page = (after: number, n: number, total: number, next: boolean) =>
    json({ total, results: Array.from({ length: n }, (_, i) => line(after + i)), ...(next ? { next: `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?after=${after + n}` } : {}) });
  const { urls, result } = await withFetch(
    (url) => {
      const after = Number(url.searchParams.get('after') ?? 0);
      return after === 0 ? page(0, 2000, 4500, true) : after === 2000 ? page(2000, 2000, 4500, true) : page(4000, 500, 4500, false);
    },
    () => searchDpeDetailed({ codesPostaux: ['77700'], consoEp: 148 })
  );
  expect(urls).toHaveLength(3);
  expect(urls[0].searchParams.get('size')).toBe('2000');
  expect(result.matches).toHaveLength(4500);
  expect(result.total).toBe(4500);
  expect(result.truncated).toBe(false);
});

test('ADEME : au-delà du plafond de lecture, la liste est tronquée et le signale (total annoncé conservé)', async () => {
  expect(MAX_ADEME_ROWS).toBe(6000);
  const { urls, result } = await withFetch(
    (url) => {
      const after = Number(url.searchParams.get('after') ?? 0);
      return json({ total: 20000, results: Array.from({ length: 2000 }, (_, i) => line(after + i)), next: `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?after=${after + 2000}` });
    },
    () => searchDpeDetailed({ codesPostaux: ['77700'], consoEp: 148 })
  );
  expect(urls).toHaveLength(3); // pas une page de plus que le plafond
  expect(result.matches).toHaveLength(6000);
  expect(result.total).toBe(20000);
  expect(result.truncated).toBe(true);
  // Plafond injectable : tronqué dès la première page.
  const small = await withFetch(() => json({ total: 2000, results: Array.from({ length: 2000 }, (_, i) => line(i)) }), () => searchDpeBySignature({ consoEp: 148 }, { codesPostaux: ['77700'] }, { maxRows: 500 }));
  expect(small.result.matches).toHaveLength(500);
  expect(small.result.truncated).toBe(true);
});

// --- BDNB : INSEE du préfixe, bâtiment résidentiel -------------------------------------------------------------------

test('BDNB : l’INSEE est le préfixe de identifiant_ban (arrondissements, Corse, codes postaux multi-communes)', () => {
  expect(inseeFromIdentifiantBan('75115_7265_00009')).toBe('75115');
  expect(inseeFromIdentifiantBan('13204_3015_00014')).toBe('13204');
  expect(inseeFromIdentifiantBan('69383_6405_00013_bis')).toBe('69383');
  expect(inseeFromIdentifiantBan('2A004_0010_00002')).toBe('2A004');
  expect(inseeFromIdentifiantBan('77449_1_00001')).toBe('77449');
  expect(inseeFromIdentifiantBan('k1')).toBeNull();
  expect(inseeFromIdentifiantBan('abcde_1_2')).toBeNull();
  expect(inseeFromIdentifiantBan(null)).toBeNull();
});

const cand = (over: Partial<Candidate>): Candidate => ({
  id: 'c1', queryId: 'q', ademeNumero: 'N', identifiantBan: null, adresse: '1 rue x', codePostal: '77700', latitude: null, longitude: null, consoEp: 148, emissionGes: 32,
  surfaceHabitable: 90, dateEtablissementDpe: null, dateVisiteDiagnostiqueur: null, dateReceptionDpe: null, etageAdeme: null, consoEfAdeme: null, ademePortee: 'logement',
  anneeConstructionAdeme: null, periodeConstruction: null, bdnbAnneeConstruction: null, bdnbHauteurMoyenne: null, bdnbSurfaceBatie: null, bdnbNbLots: null, bdnbNbNiveau: null,
  bdnbDpeBatiment: null, bdnbEnrichedAt: null, status: 'a_verifier', notes: null, ...over,
} as Candidate);

test('plan d’enrichissement : INSEE de la clé, pas du code postal (CP 77700 → 77449 ; 75015 → 75115)', () => {
  const q = { consoEpMin: 148, emissionGesMin: 32, surfaceMin: null, surfaceMax: null, etageMin: null, dateDpe: null, energieFinaleKwh: null, nbNiveaux: null, anneeConstruction: null, nbNiveauMax: null, nbLotsMin: null, nbLotsMax: null };
  const plan = planEnrichment(q, [
    cand({ id: 'a', identifiantBan: '77449_1530_00009', codePostal: '77700' }),
    cand({ id: 'b', identifiantBan: '75115_7265_00009', codePostal: '75015' }),
    cand({ id: 'c', identifiantBan: '77111_0020_00004', codePostal: '77700' }), // même code postal, autre commune
    cand({ id: 'd', identifiantBan: 'sansprefixe', codePostal: '77700' }),
  ]);
  expect(plan.targets.map((t) => t.codeInsee).sort()).toEqual(['75115', '77111', '77449']);
});

const rows: RawBdnbLine[] = [
  { batiment_groupe_id: 'annexe', usage_principal_bdnb_open: null, surface_emprise_sol: 66, nb_niveau: null, nb_log: null } as RawBdnbLine,
  { batiment_groupe_id: 'petite', usage_principal_bdnb_open: 'Résidentiel individuel', surface_emprise_sol: 108, nb_niveau: 1, nb_log: 1 } as RawBdnbLine,
  { batiment_groupe_id: 'grande', usage_principal_bdnb_open: 'Résidentiel individuel', surface_emprise_sol: 178, nb_niveau: 2, nb_log: 1 } as RawBdnbLine,
  { batiment_groupe_id: 'collectif', usage_principal_bdnb_open: 'Résidentiel collectif', surface_emprise_sol: 400, nb_niveau: 4, nb_log: 12 } as RawBdnbLine,
];

test('BDNB : plusieurs bâtiments à une adresse — une maison prend le résidentiel individuel (jamais l’annexe)', () => {
  expect(pickBuilding(rows, 'maison')?.batiment_groupe_id).toBe('grande');
  expect(pickBuilding([rows[0], rows[3]], 'maison')?.batiment_groupe_id).toBe('collectif'); // sinon un bâtiment résidentiel
  expect(pickBuilding([rows[0], { ...rows[0], batiment_groupe_id: 'annexe2', surface_emprise_sol: 90 }], 'maison')?.batiment_groupe_id).toBe('annexe2'); // aucun résidentiel : la plus grande emprise
  expect(pickBuilding([rows[0]], 'maison')?.batiment_groupe_id).toBe('annexe');
  expect(pickBuilding([], 'maison')).toBeNull();
  // Sans type de bien ou pour un appartement : premier bâtiment résidentiel, sinon le premier (aucune annexe en tête).
  expect(pickBuilding(rows, null)?.batiment_groupe_id).toBe('petite');
  expect(pickBuilding(rows, 'appartement')?.batiment_groupe_id).toBe('petite');
  expect(pickBuilding([rows[0], { ...rows[0], batiment_groupe_id: 'second' }], null)?.batiment_groupe_id).toBe('annexe');
});

test('BDNB : enrichBuilding choisit le bâtiment d’une maison dans la réponse ; la clé de cache distingue maison et appartement', async () => {
  clearBdnbCache();
  const body = rows.map((r) => ({ ...r, cle_interop_adr_principale_ban: '77449_1530_00009', hauteur_mean: 5, annee_construction: 2008, nb_log_rnc: null, libelle_adr_principale_ban: 'x', classe_bilan_dpe: null }));
  const { result: maison } = await withFetch(() => json(body), () => enrichBuilding('77449', '77449_1530_00009', 'maison'));
  expect(maison?.batimentGroupeId).toBe('grande');
  expect(maison?.nbNiveau).toBe(2);
  const { result: defaut, urls } = await withFetch(() => json(body), () => enrichBuilding('77449', '77449_1530_00009'));
  expect(defaut?.batimentGroupeId).toBe('petite');
  // Deux requêtes (table de liaison, puis données) : la seconde porte les champs utilisés et le filtre sur l'adresse principale.
  expect(urls).toHaveLength(2);
  expect(urls[1].searchParams.get('select')).toContain('usage_principal_bdnb_open');
  expect(urls[1].searchParams.get('cle_interop_adr_principale_ban')).toBe('in.(77449_1530_00009)');
  // Cache : une recherche « maison » ne réutilise pas le résultat d'un appartement à la même adresse.
  clearBdnbCache();
  const target = [{ codeInsee: '77449', identifiantBan: '77449_1530_00009' }];
  const first = await withFetch(() => json(body), () => enrichBuildingsDetailed(target, { typeBien: null }));
  const second = await withFetch(() => json(body), () => enrichBuildingsDetailed(target, { typeBien: 'maison' }));
  expect(first.urls).toHaveLength(2); // table de liaison + données
  expect(second.urls).toHaveLength(2);
  const out = [...second.result.outcomes.values()][0];
  expect(out.status === 'found' && out.value.batimentGroupeId).toBe('grande');
  clearBdnbCache();
});

test('BDNB : budget de temps — passé le délai, plus aucune requête ; les clés restantes sont des échecs (jamais « absent »)', async () => {
  clearBdnbCache();
  const targets = Array.from({ length: 6 }, (_, i) => ({ codeInsee: '77449', identifiantBan: `77449_${i}_00001` }));
  const { result, urls } = await withFetch(async () => { await new Promise((r) => setTimeout(r, 40)); return json([]); }, () => enrichBuildingsDetailed(targets, { concurrency: 1, budgetMs: 70, batchSize: 1 }));
  expect(urls.length).toBeLessThan(6);
  const failed = [...result.outcomes.values()].filter((o) => o.status === 'failed');
  expect(failed.length).toBe(6 - urls.length);
  expect(failed.every((o) => o.status === 'failed' && !o.rateLimited)).toBe(true);
  clearBdnbCache();
});

// --- Carte -----------------------------------------------------------------------------------------------------------

test('carte : centre de départ = barycentre du premier code postal, sinon des adresses, sinon la France (plus de centre fixe sur Marseille)', () => {
  const c = (lat: number | null, lng: number | null, cp: string) => ({ latitude: lat, longitude: lng, codePostal: cp });
  const list = [c(48.84, 2.3, '75015'), c(48.86, 2.32, '75015'), c(45.75, 4.85, '69003')];
  const first = initialMapCenter(list, '75015');
  expect(first.center[0]).toBeCloseTo(2.31, 5);
  expect(first.center[1]).toBeCloseTo(48.85, 5);
  expect(first.zoom).toBe(12);
  expect(initialMapCenter(list, '99999').center[1]).toBeCloseTo((48.84 + 48.86 + 45.75) / 3, 5); // code absent : toutes les adresses
  expect(initialMapCenter([c(null, null, '75015')], '75015')).toEqual({ center: [2.35, 46.6], zoom: 5 });
  expect(initialMapCenter([], null).center).not.toEqual([5.37, 43.3]);
});
