import { test, expect } from '@playwright/test';
import { BIG_CITIES, bigCityOf, wholeBigCity, withinOneBigCity } from '../lib/arrondissements';
import { communeOfAddress, placeSuggestions } from '../lib/communes';
import { placeLabels } from '../lib/places';
import { criteriaQuery, criteriaToAnswers, parseCriteria } from '../lib/resume-criteria';
import { etageIndicator, scoreCandidate, type ScoringQuery } from '../lib/scoring';
import { newSearchQuerySchema } from '../types/dpe';
import { SOURCES_NOTICE } from '../lib/legal';

// Parcours de saisie « France entière » : grandes villes, suggestions de lieux, maison sans étage, critères de reprise.

const BASE = { consoEp: 177, emissionGes: 29 };

test('grandes villes : 16 + 21 + 9 codes, « toute la ville » reconnue, mélange de villes refusé', () => {
  expect(BIG_CITIES.marseille.codes).toHaveLength(16);
  expect(BIG_CITIES.paris.codes).toHaveLength(21);
  expect(BIG_CITIES.lyon.codes).toHaveLength(9);
  expect(bigCityOf('75116')).toBe('paris');
  expect(bigCityOf('69100')).toBeNull();
  expect(wholeBigCity(BIG_CITIES.paris.codes)).toBe('paris');
  expect(wholeBigCity(['75001', '75002'])).toBeNull();
  expect(withinOneBigCity(['75001', '75002', '75003', '75004', '75005', '75006'])).toBe(true);
  expect(withinOneBigCity(['75001', '69001'])).toBe(false);
  expect(withinOneBigCity([])).toBe(false);
});

test('schéma : cinq codes postaux au plus, sauf « toute la ville » de Paris, Lyon ou Marseille', () => {
  const ok = (codesPostaux: string[]) => newSearchQuerySchema.safeParse({ ...BASE, codesPostaux }).success;
  expect(ok(['33000', '31000', '44000', '75015', '69003'])).toBe(true);
  expect(ok(['33000', '31000', '44000', '75015', '69003', '13004'])).toBe(false);
  expect(ok(BIG_CITIES.paris.codes)).toBe(true);
  expect(ok(BIG_CITIES.lyon.codes)).toBe(true);
  expect(ok([...BIG_CITIES.paris.codes, '69001'])).toBe(false);
  expect(newSearchQuerySchema.safeParse({ ...BASE, codesPostaux: [] }).success).toBe(false);
  // Type de bien : maison, appartement ou absent.
  expect(newSearchQuerySchema.parse({ ...BASE, codesPostaux: ['75015'], typeBien: 'maison' }).typeBien).toBe('maison');
  expect(newSearchQuerySchema.parse({ ...BASE, codesPostaux: ['75015'] }).typeBien).toBeNull();
  expect(newSearchQuerySchema.safeParse({ ...BASE, codesPostaux: ['75015'], typeBien: 'chalet' }).success).toBe(false);
});

test('suggestions : « Toute la ville » en tête pour Paris, Lyon, Marseille (jamais pour un code postal saisi)', () => {
  for (const [q, big, n] of [['marseille', 'marseille', 16], ['paris', 'paris', 21], ['lyon', 'lyon', 9]] as const) {
    const s = placeSuggestions(q);
    expect(s[0], q).toMatchObject({ kind: 'ville', label: BIG_CITIES[big].name, grande: big });
    expect((s[0] as { codesPostaux: string[] }).codesPostaux, q).toHaveLength(n);
    expect(s.slice(1).every((x) => x.kind === 'cp'), q).toBe(true);
  }
  expect(placeSuggestions('13004').every((x) => x.kind === 'cp')).toBe(true);
  expect(placeSuggestions('13004')[0]).toMatchObject({ codePostal: '13004', label: 'Marseille 4e' });
});

test('suggestions : commune à plusieurs codes postaux (≤ 5) proposée en entier ; au-delà de 5 (hors grandes villes) non', () => {
  const bordeaux = placeSuggestions('bordeaux').find((x) => x.kind === 'ville');
  expect(bordeaux).toMatchObject({ kind: 'ville', label: 'Bordeaux', grande: null });
  expect((bordeaux as { codesPostaux: string[] }).codesPostaux).toEqual(['33000', '33100', '33200', '33300', '33800']);
  // Toulouse compte 6 codes postaux : « Toute la ville » dépasserait le plafond de 5, on ne la propose pas.
  expect(placeSuggestions('toulouse').some((x) => x.kind === 'ville' && x.label === 'Toulouse')).toBe(false);
  // Saint-Étienne : accents, tirets et ST/SAINT indifférents.
  for (const q of ['st etienne', 'Saint-Étienne', 'SAINT ETIENNE']) {
    expect(placeSuggestions(q, 200).some((x) => x.kind === 'cp' && x.codePostal === '42000' && x.label === 'Saint-Etienne'), q).toBe(true);
  }
});

test('commune d’une adresse : celle de l’INSEE de sa clé BAN pour un code postal multi-communes', () => {
  expect(communeOfAddress('13004', '13204_2400_00039')).toBe('Marseille 4e');
  expect(communeOfAddress('77700', '77111_0001_00001')).toBe('Chessy');
  expect(communeOfAddress('77700', '77132_0001_00001')).toBe('Coupvray');
  expect(communeOfAddress('77700', null)).toMatch(/^Bailly Romainvilliers et \d+ autres communes$/);
  expect(communeOfAddress('00000', null)).toBeNull();
});

test('lieux affichés : toute la ville, codes postaux avec leur commune, ancien « Tout Marseille »', () => {
  const base = { chercherToutMarseille: false, codePostal: '13004' };
  expect(placeLabels({ ...base, chercherToutMarseille: true, codesPostaux: null })).toEqual(['Tout Marseille']);
  expect(placeLabels({ ...base, codesPostaux: BIG_CITIES.paris.codes })).toEqual(['Tout Paris']);
  expect(placeLabels({ ...base, codesPostaux: BIG_CITIES.marseille.codes })).toEqual(['Tout Marseille']); // ancien parcours : 16 arrondissements cochés
  expect(placeLabels({ ...base, codesPostaux: ['13004', '75015'] })).toEqual(['13004 Marseille 4e', '75015 Paris 15e']);
  expect(placeLabels({ ...base, codesPostaux: null })).toEqual(['13004 Marseille 4e']);
});

test('reprise : type de bien (rv), codes postaux de toute la France, Paris et Lyon en entier (rt)', () => {
  const A = { conso: '177', ges: '29', etage: '', codesPostaux: ['33000', '75015'], chercherToutMarseille: false, typeBien: 'appartement' as const, surfaceApprox: '', anneeConstruction: '', dateDpe: '' };
  const q = criteriaQuery(A);
  expect(new URLSearchParams(q).get('rv')).toBe('a');
  expect(new URLSearchParams(q).get('rz')).toBe('33000,75015');
  const back = parseCriteria(new URLSearchParams(q));
  expect(back).toMatchObject({ typeBien: 'appartement', codesPostaux: ['33000', '75015'] });
  expect(criteriaToAnswers(back!)).toMatchObject({ typeBien: 'appartement', codesPostaux: ['33000', '75015'] });

  const paris = criteriaQuery({ ...A, codesPostaux: BIG_CITIES.paris.codes, typeBien: 'peu-importe' });
  expect(new URLSearchParams(paris).get('rt')).toBe('paris');
  expect(new URLSearchParams(paris).has('rz')).toBe(false);
  expect(paris.length).toBeLessThan(60);
  expect(criteriaToAnswers(parseCriteria(new URLSearchParams(paris))!).codesPostaux).toEqual(BIG_CITIES.paris.codes);
  expect(new URLSearchParams(criteriaQuery({ ...A, codesPostaux: [], chercherToutMarseille: true })).get('rt')).toBe('1');

  // Maison : ni étage ni niveaux repris.
  const maison = criteriaQuery({ ...A, etage: '3', nbNiveaux: '5', typeBien: 'maison' });
  expect(maison).not.toMatch(/re=|rn=/);
  expect(new URLSearchParams(maison).get('rv')).toBe('m');

  // Lien antérieur au choix du type : « peu importe » (aucun filtre, comme la recherche d'origine).
  expect(criteriaToAnswers(parseCriteria(new URLSearchParams('rc=177&rg=29&rz=13004'))!).typeBien).toBe('peu-importe');
  // Falsification : type inconnu, code postal mal formé, six codes de villes différentes, ville inconnue.
  for (const bad of ['rc=177&rg=29&rv=z', 'rc=177&rg=29&rz=1300', 'rc=177&rg=29&rz=33000,31000,44000,75015,69003,13004', 'rc=177&rg=29&rt=nice']) {
    expect(parseCriteria(new URLSearchParams(bad)), bad).toBeNull();
  }
});

// --- Maison : pas d'étage ------------------------------------------------------------------------------------------

const SQ: ScoringQuery = { consoEpMin: 177, emissionGesMin: 29, surfaceMin: null, surfaceMax: null, etageMin: 3, dateDpe: null, anneeConstruction: null, nbNiveauMax: null, nbLotsMin: null, nbLotsMax: null };
const CAND = { consoEp: 177, emissionGes: 29, surfaceHabitable: 80, dateEtablissementDpe: null, dateVisiteDiagnostiqueur: null, dateReceptionDpe: null, etageAdeme: 3, anneeConstructionAdeme: null, periodeConstruction: null, bdnbAnneeConstruction: null, bdnbHauteurMoyenne: null, bdnbSurfaceBatie: null, bdnbNbLots: null, bdnbNbNiveau: null, bdnbDpeBatiment: null, adresse: '1 RUE A 13004 MARSEILLE', codePostal: '13004', identifiantBan: null, latitude: null, longitude: null } as unknown as Parameters<typeof scoreCandidate>[1];

test('maison : etageIndicator renvoie null et l’étage n’apparaît ni en critère ni en indicateur', () => {
  expect(etageIndicator({ ...SQ, typeBien: 'maison' }, CAND)).toBeNull();
  const house = scoreCandidate({ ...SQ, typeBien: 'maison' }, CAND);
  expect(house.etage).toBeNull();
  expect(house.criteria.some((c) => c.key === 'etage')).toBe(false);
  // Appartement (ou ancienne recherche sans type) : comportement inchangé.
  expect(etageIndicator({ ...SQ, typeBien: 'appartement' }, CAND)?.status).toBe('confirmed');
  expect(etageIndicator(SQ, CAND)?.status).toBe('confirmed');
  expect(scoreCandidate(SQ, CAND).criteria.some((c) => c.key === 'etage')).toBe(true);
});

// --- Pied de page / route de suggestions -----------------------------------------------------------------------------

test('sources : La Poste (Base officielle des codes postaux, Licence Ouverte 2.0) citée', () => {
  expect(SOURCES_NOTICE).toContain('La Poste, Base officielle des codes postaux (Licence Ouverte 2.0)');
});

test('GET /api/communes?verify= : un code postal n’est un lieu que si un mot lu à côté est le nom de SA commune', async ({ request }) => {
  const verify = async (list: unknown) => request.get(`/api/communes?verify=${encodeURIComponent(JSON.stringify(list))}`);
  const ok = await verify([
    { codePostal: '31000', noms: ['toulouse'] }, // bon nom
    { codePostal: '18000', noms: ['g lg', 'rte'] }, // bruit : « Bourges » n'a pas été lu
    { codePostal: '42000', noms: ['saint etienne', 'etienne'] }, // accents et tirets indifférents
    { codePostal: '71270', noms: ['varennes'] }, // le code existe, pas ce nom
    { codePostal: '64000', noms: ['lyon'] }, // un autre nom de commune
  ]);
  expect(ok.status()).toBe(200);
  expect((await ok.json()).verified).toEqual(['31000', '42000']);
  expect((await (await verify([{ codePostal: '71270', noms: ['charette varennes'] }])).json()).verified).toEqual(['71270']);
  for (const bad of [[{ codePostal: '3100', noms: ['toulouse'] }], [{ codePostal: '31000', noms: ['Toulouse 2'] }], [{ codePostal: '31000', noms: ['ab'] }], Array.from({ length: 7 }, () => ({ codePostal: '31000', noms: ['toulouse'] })), 'x']) {
    expect((await verify(bad)).status(), JSON.stringify(bad)).toBe(400);
  }
  expect((await request.get('/api/communes?verify=pas-du-json')).status()).toBe(400);
});

test('GET /api/communes : publique, suggestions et libellés, entrées invalides refusées', async ({ request }) => {
  const r = await request.get('/api/communes?q=marseille');
  expect(r.status()).toBe(200);
  const body = await r.json();
  expect(body.suggestions[0]).toMatchObject({ kind: 'ville', label: 'Marseille', grande: 'marseille' });
  expect(JSON.stringify(body).length).toBeLessThan(4000); // quelques suggestions, jamais la table

  expect((await (await request.get('/api/communes?q=a')).json()).suggestions).toEqual([]);
  expect((await (await request.get('/api/communes?codes=75015,13004')).json()).labels).toEqual({ '75015': 'Paris 15e', '13004': 'Marseille 4e' });
  expect((await request.get('/api/communes?codes=75015,abc')).status()).toBe(400);
  expect((await request.get(`/api/communes?q=${'x'.repeat(41)}`)).status()).toBe(400);
});
