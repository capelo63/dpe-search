import { test, expect } from '@playwright/test';
import { setBdnbReserver, enrichBuildings, enrichBuildingsDetailed, hasHouseNumber, inseeFromIdentifiantBan, clearBdnbCache, BDNB_ENRICHMENT_LIMIT } from '../lib/bdnb';
import { planEnrichment } from '../lib/enrich-plan';
import type { Candidate } from '../types/dpe';

/** Clés demandées par une requête (`eq.k` ou `in.(k1,k2)`), pour la table de liaison (cle_interop_adr) ou les données (cle_interop_adr_principale_ban). */
const listOf = (v: string | null): string[] => {
  const m = (v ?? '').match(/^(?:eq\.|in\.\()(.*?)\)?$/);
  return m && m[1] ? m[1].split(',') : [];
};
const dataKeysOf = (input: RequestInfo | URL) => listOf(new URL(String(input)).searchParams.get('cle_interop_adr_principale_ban'));
/** Première clé de la requête de données (les tests à clé unique, ou `batchSize: 1`). */
const cleOf = (input: RequestInfo | URL) => dataKeysOf(input)[0] ?? '';

/** Journal des requêtes HTTP vues par setFetch : étape 1 (liaison) et étape 2 (données, avec les clés demandées). */
let http: { step: 'rel' | 'data'; keys: string[]; offset: number; url: string }[] = [];

/**
 * Remplace fetch par un faux BDNB : l'étape 1 de lib/bdnb.ts (table de liaison adresse → bâtiment) est servie ici
 * (un bâtiment par clé), le reste par `inner`, qui ne voit donc que les requêtes de DONNÉES (une par lot et par essai).
 * Pour une requête à clé unique, les lignes 200 reçoivent `cle_interop_adr_principale_ban` (comme l'API réelle).
 */
function setFetch(inner: typeof fetch): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const offset = Number(u.searchParams.get('offset') ?? 0);
    if (u.pathname.endsWith('/rel_batiment_groupe_adresse')) {
      const keys = listOf(u.searchParams.get('cle_interop_adr'));
      http.push({ step: 'rel', keys, offset, url: String(input) });
      return new Response(JSON.stringify(keys.map((k) => ({ cle_interop_adr: k, batiment_groupe_id: `bg-${k}` })).slice(offset, offset + 10)), { status: 200 });
    }
    http.push({ step: 'data', keys: dataKeysOf(input), offset, url: String(input) });
    const res = await inner(input, init);
    const keys = dataKeysOf(input);
    if (res.ok && keys.length === 1) {
      const body = await res.clone().json().catch(() => null);
      if (Array.isArray(body)) return new Response(JSON.stringify(body.map((r) => ({ cle_interop_adr_principale_ban: keys[0], ...r }))), { status: 200 });
    }
    return res;
  }) as typeof fetch;
}

// Quota BDNB : moins d'appels par recherche. fetch est remplacé par un
// compteur (aucun appel réseau réel).

const realFetch = globalThis.fetch;
let calls: string[] = [];
const LIGNE = { batiment_groupe_id: 'bg', libelle_adr_principale_ban: 'x', hauteur_mean: null, annee_construction: 1900, nb_log: 5, nb_log_rnc: null, nb_niveau: 3, surface_emprise_sol: null, classe_bilan_dpe: null };

test.beforeEach(() => {
  setBdnbReserver(async () => ({ ok: true })); // le plafond global a ses propres tests (quotas.spec.ts)
  clearBdnbCache();
  calls = [];
  http = [];
  setFetch((async (input: RequestInfo | URL) => {
    const keys = dataKeysOf(input);
    calls.push(...keys);
    return new Response(JSON.stringify(keys.map((k) => ({ ...LIGNE, batiment_groupe_id: `bg-${k}`, cle_interop_adr_principale_ban: k }))), { status: 200 });
  }) as typeof fetch);
});

test.afterAll(() => {
  globalThis.fetch = realFetch;
});

test('hasHouseNumber : une clé de rue (sans numéro) n’est jamais interrogée', () => {
  expect(hasHouseNumber('13204_3015_00014')).toBe(true);
  expect(hasHouseNumber('13204_3495')).toBe(false);
  expect(hasHouseNumber(null)).toBe(false);
});

test('aucun appel pour les clés sans numéro de voie', async () => {
  const res = await enrichBuildings([
    { codeInsee: '13204', identifiantBan: '13204_3495' },
    { codeInsee: '13204', identifiantBan: '13204_8167' },
    { codeInsee: '13204', identifiantBan: null },
  ]);
  expect(calls).toHaveLength(0);
  expect(res).toEqual([null, null, null]);
});

test('une seule requête par clé de bâtiment, même partagée par plusieurs candidats', async () => {
  const res = await enrichBuildings([
    { codeInsee: '13204', identifiantBan: '13204_4041_00009' },
    { codeInsee: '13204', identifiantBan: '13204_4041_00009' },
    { codeInsee: '13204', identifiantBan: '13204_3015_00014' },
  ]);
  expect(calls.sort()).toEqual(['13204_3015_00014', '13204_4041_00009']);
  expect(res[0]?.anneeConstruction).toBe(1900);
  expect(res[1]).toEqual(res[0]);
});

test('cache par clé : une recherche suivante sur le même bâtiment ne réinterroge pas BDNB', async () => {
  await enrichBuildings([{ codeInsee: '13204', identifiantBan: '13204_1262_00025' }]);
  await enrichBuildings([{ codeInsee: '13204', identifiantBan: '13204_1262_00025' }]);
  expect(calls).toHaveLength(1);
});

test('plafond de clés distinctes par appel', async () => {
  const targets = Array.from({ length: BDNB_ENRICHMENT_LIMIT + 10 }, (_, i) => ({
    codeInsee: '13204',
    identifiantBan: `13204_${1000 + i}_00001`,
  }));
  await enrichBuildings(targets);
  expect(calls).toHaveLength(BDNB_ENRICHMENT_LIMIT);
});

test('BDNB en timeout (500 57014), 504 ou coupure réseau : aucune exception, null par clé, échecs comptés', async () => {
  setFetch((async (input: RequestInfo | URL) => {
    const key = cleOf(input);
    if (key.endsWith('_00001')) {
      return new Response('{"code":"57014","message":"canceling statement due to statement timeout"}', { status: 500 });
    }
    if (key.endsWith('_00002')) return new Response('', { status: 504 });
    if (key.endsWith('_00003')) throw new TypeError('fetch failed');
    return new Response(
      JSON.stringify([{ batiment_groupe_id: 'bg', libelle_adr_principale_ban: 'x', hauteur_mean: null, annee_construction: 1900, nb_log: 5, nb_log_rnc: null, nb_niveau: 3, surface_emprise_sol: null, classe_bilan_dpe: null }]),
      { status: 200 }
    );
  }) as typeof fetch);

  const stats = { failed: 0 };
  const res = await enrichBuildings(
    [
      { codeInsee: '13204', identifiantBan: '13204_9_00001' },
      { codeInsee: '13204', identifiantBan: '13204_9_00002' },
      { codeInsee: '13204', identifiantBan: '13204_9_00003' },
      { codeInsee: '13204', identifiantBan: '13204_9_00004' },
    ],
    stats,
    { batchSize: 1 } // une clé par lot : l'échec d'un lot ne touche que sa clé
  );
  expect(res.slice(0, 3)).toEqual([null, null, null]);
  expect(res[3]?.anneeConstruction).toBe(1900); // une clé en échec ne fait pas perdre les autres
  expect(stats.failed).toBe(3);
});

test('un échec n’est jamais mis en cache : la recherche suivante réessaie', async () => {
  let attempts = 0;
  setFetch((async () => {
    attempts += 1;
    return attempts === 1 ? new Response('', { status: 504 }) : new Response('[]', { status: 200 });
  }) as typeof fetch);
  const target = [{ codeInsee: '13204', identifiantBan: '13204_8_00001' }];
  expect(await enrichBuildings(target)).toEqual([null]);
  expect(await enrichBuildings(target)).toEqual([null]);
  expect(attempts).toBe(2);
});

// --- 429 : nouvel essai espacé, arrêt si le plafond persiste, jamais d'échec pris pour « absent » ni mis en cache ---
const ROW = [{ batiment_groupe_id: 'bg', libelle_adr_principale_ban: 'x', hauteur_mean: null, annee_construction: 1900, nb_log: 5, nb_log_rnc: null, nb_niveau: 3, surface_emprise_sol: null, classe_bilan_dpe: null }];
const T = (n: number) => ({ codeInsee: '13204', identifiantBan: `13204_${n}_00001` });

test('429 : nouvel essai après le délai demandé (Retry-After), puis succès ; les attentes sont celles de l’API', async () => {
  const waits: number[] = [];
  let n = 0;
  setFetch((async () => (++n === 1 ? new Response('quota', { status: 429, headers: { 'Retry-After': '2' } }) : new Response(JSON.stringify(ROW), { status: 200 }))) as typeof fetch);
  const r = await enrichBuildingsDetailed([T(1)], { sleep: async (ms) => void waits.push(ms) });
  expect(r.outcomes.get('13204|13204_1_00001')?.status).toBe('found');
  expect(r.requests).toBe(4); // 2 requêtes (liaison + données) par essai, 2 essais
  expect(waits).toEqual([2000]);
  expect(r.rateLimited).toBe(false);
});

test('429 sans Retry-After : délai croissant ; 429 persistant : 3 essais, puis arrêt des requêtes restantes (aucune insistance)', async () => {
  const waits: number[] = [];
  const seen: string[] = [];
  setFetch((async (input: RequestInfo | URL) => {
    seen.push(cleOf(input));
    return new Response('', { status: 429 });
  }) as typeof fetch);
  const r = await enrichBuildingsDetailed([T(1), T(2), T(3), T(4)], { sleep: async (ms) => void waits.push(ms), retryDelayMs: 100, concurrency: 1, maxRetries: 2, batchSize: 1 });
  expect(waits).toEqual([100, 200]); // espacés
  expect(seen.filter((k) => k === '13204_1_00001')).toHaveLength(3); // 1 essai + 2 nouveaux essais
  expect(seen.filter((k) => k !== '13204_1_00001')).toHaveLength(0); // les autres clés ne sont pas envoyées
  expect(r.rateLimited).toBe(true);
  expect(r.requests).toBe(6); // 3 essais × (liaison + données)
  for (const t of [1, 2, 3, 4]) expect(r.outcomes.get(`13204|13204_${t}_00001`)).toMatchObject({ status: 'failed', rateLimited: true });
});

test('un échec n’est jamais « absent » et n’est jamais mis en cache : le clic suivant réinterroge', async () => {
  let n = 0;
  setFetch((async () => (++n === 1 ? new Response('', { status: 504 }) : new Response('[]', { status: 200 }))) as typeof fetch);
  const first = await enrichBuildingsDetailed([T(7)]);
  expect(first.outcomes.get('13204|13204_7_00001')).toMatchObject({ status: 'failed', rateLimited: false });
  const second = await enrichBuildingsDetailed([T(7)]);
  expect(second.outcomes.get('13204|13204_7_00001')).toEqual({ status: 'absent' }); // réponse vide authentique
  const third = await enrichBuildingsDetailed([T(7)]);
  expect(third.requests).toBe(0); // l'absence, elle, est mise en cache
  expect(n).toBe(2);
});

// --- Plan d'enrichissement (bouton « Affiner » / « Voir le bâtiment ») ---
const QUERY = { consoEpMin: 148, emissionGesMin: 32, surfaceMin: null, surfaceMax: null, etageMin: null, dateDpe: null, anneeConstruction: null, nbNiveauMax: null, nbLotsMin: null, nbLotsMax: null };
const cand = (i: number, over: Partial<Candidate> = {}): Candidate => ({
  id: `c${i}`, queryId: 'q', ademeNumero: `N${String(i).padStart(3, '0')}`, identifiantBan: `13204_${1000 + i}_00001`, adresse: `${i} Rue X 13004 Marseille`, codePostal: '13004',
  latitude: 43.3, longitude: 5.4, consoEp: 148, emissionGes: 32, surfaceHabitable: null, dateEtablissementDpe: null, dateVisiteDiagnostiqueur: null, dateReceptionDpe: null,
  etageAdeme: null, anneeConstructionAdeme: null, periodeConstruction: null, bdnbAnneeConstruction: null, bdnbHauteurMoyenne: null, bdnbSurfaceBatie: null, bdnbNbLots: null, bdnbNbNiveau: null,
  bdnbDpeBatiment: null, bdnbEnrichedAt: null, status: 'a_verifier', notes: null, createdAt: '2026-12-01T00:00:00Z', ...over,
} as Candidate);

test('plan : « Affiner » = 25 bâtiments au plus ; les déjà enrichis, les rues sans numéro et les doublons de clé sont ignorés', () => {
  const cs = [
    ...Array.from({ length: 40 }, (_, i) => cand(i)),
    cand(100, { identifiantBan: '13204_3495' }), // rue entière
    cand(101, { identifiantBan: '13204_1000_00001' }), // même clé que c0
  ];
  const plan = planEnrichment(QUERY, cs);
  expect(plan.targets).toHaveLength(BDNB_ENRICHMENT_LIMIT);
  expect(plan.targets.every((t) => hasHouseNumber(t.identifiantBan))).toBe(true);
  // Déjà enrichis (même « absent » : date renseignée) : jamais redemandés.
  const done = cs.map((c) => ({ ...c, bdnbEnrichedAt: '2026-12-02T00:00:00Z' }));
  expect(planEnrichment(QUERY, done).targets).toHaveLength(0);
});

test('plan : « Voir le bâtiment » = la seule clé du candidat ; sans numéro de voie, aucune clé (noNumber)', () => {
  const cs = [cand(1), cand(2), cand(3, { identifiantBan: '13204_3495' })];
  expect(planEnrichment(QUERY, cs, { candidateId: 'c2' }).targets).toEqual([{ codeInsee: '13204', identifiantBan: '13204_1002_00001' }]);
  const none = planEnrichment(QUERY, cs, { candidateId: 'c3' });
  expect(none.targets).toHaveLength(0);
  expect(none.noNumber).toBe(true);
});


// --- Reprise des infos de bâtiment d'une recherche précédente (lib/building-reuse.ts) ---
import { pickReusable, isReusedFromPrevious, type ReusableRow } from '../lib/building-reuse';

const reuseRow = (key: string, at: string | null, annee: number | null = 1950): ReusableRow => ({
  identifiant_ban: key,
  bdnb_annee_construction: annee,
  bdnb_hauteur_moyenne: null,
  bdnb_surface_batie: null,
  bdnb_nb_lots: 12,
  bdnb_nb_niveau: 5,
  bdnb_dpe_batiment: null,
  bdnb_enriched_at: at,
});

test('reprise : 30 jours au plus, la plus récente gagne, « absent » daté repris, non datée (échec) jamais, autres clés ignorées', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const day = (n: number) => new Date(now.getTime() - n * 24 * 3600 * 1000).toISOString();
  const out = pickReusable(
    [
      reuseRow('13204_A', day(29)), // dans la limite
      reuseRow('13204_B', day(31)), // trop ancien
      reuseRow('13204_C', day(10), 1900),
      reuseRow('13204_C', day(2), 1950), // plus récent : gagne
      reuseRow('13204_D', day(5), null), // « absent de la BDNB » daté : repris (valeurs nulles)
      reuseRow('13204_E', null), // jamais enrichi / échec (rien d'enregistré) : jamais repris
      reuseRow('13204_X', day(1)), // clé non demandée
    ],
    ['13204_A', '13204_B', '13204_C', '13204_D', '13204_E'],
    now
  );
  expect([...out.keys()].sort()).toEqual(['13204_A', '13204_C', '13204_D']);
  expect(out.get('13204_C')?.bdnbAnneeConstruction).toBe(1950);
  expect(out.get('13204_D')?.bdnbAnneeConstruction).toBeNull();
  expect(out.get('13204_D')?.bdnbEnrichedAt).toBe(day(5)); // la date d'origine est conservée
});

test('reprise : « reprise » = donnée antérieure à la création de la recherche', () => {
  expect(isReusedFromPrevious('2026-12-10T10:00:00Z', '2026-12-11T10:00:00Z')).toBe(true);
  expect(isReusedFromPrevious('2026-12-11T10:05:00Z', '2026-12-11T10:00:00Z')).toBe(false);
  expect(isReusedFromPrevious(null, '2026-12-11T10:00:00Z')).toBe(false);
});

// --- Classement des réponses : « pas de données » (réponse vide ou refus 4xx) ≠ panne (délai, 5xx, 429) ---
test('4xx autre que 408 et 429 : « refusé » (pas de données de bâtiment), rien en cache ; 408, 429, 5xx et délai : « échec » (réessaie)', async () => {
  const code = { current: 400 };
  setFetch((async () => new Response('{"message":"x"}', { status: code.current })) as typeof fetch);
  for (const status of [400, 401, 403, 404, 406, 416, 422]) {
    code.current = status;
    const r = await enrichBuildingsDetailed([T(20 + status % 10)], { sleep: async () => {} });
    expect(Array.from(r.outcomes.values())[0], String(status)).toMatchObject({ status: 'rejected', httpStatus: status });
  }
  for (const status of [408, 500, 502, 503, 504]) {
    code.current = status;
    const r = await enrichBuildingsDetailed([T(40 + status % 10)], { sleep: async () => {} });
    expect(Array.from(r.outcomes.values())[0], String(status)).toMatchObject({ status: 'failed', rateLimited: false });
  }
  code.current = 429;
  const limited = await enrichBuildingsDetailed([T(60)], { sleep: async () => {}, maxRetries: 0 });
  expect(Array.from(limited.outcomes.values())[0]).toMatchObject({ status: 'failed', rateLimited: true });
  setFetch((async () => { throw new DOMException('timeout', 'TimeoutError'); }) as typeof fetch);
  const slow = await enrichBuildingsDetailed([T(61)], { sleep: async () => {} });
  expect(Array.from(slow.outcomes.values())[0]).toMatchObject({ status: 'failed', rateLimited: false });
});

test('clé de Clermont-Ferrand (2 boulevard Lavoisier) : INSEE 63113 tiré du préfixe, numéro de voie reconnu, première requête sur la clé d’adresse', async () => {
  const id = '63113_2605_00002';
  expect(inseeFromIdentifiantBan(id)).toBe('63113');
  expect(hasHouseNumber(id)).toBe(true);
  let url = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => { url ||= String(input); return new Response('[]', { status: 200 }); }) as typeof fetch;
  const r = await enrichBuildingsDetailed([{ codeInsee: inseeFromIdentifiantBan(id)!, identifiantBan: id }]);
  expect(r.outcomes.get(`63113|${id}`)).toEqual({ status: 'absent' });
  const q = new URL(url).searchParams;
  expect(q.get('cle_interop_adr')).toBe(`in.(${id})`);
});

// --- 500 / 57014 (« canceling statement due to statement timeout », observé en production sur 63113_2605_00002) ---
const STMT = () => new Response('{"code":"57014","details":null,"hint":null,"message":"canceling statement due to statement timeout"}', { status: 500 });
const K = { codeInsee: '63113', identifiantBan: '63113_2605_00002' };
const out = (r: Awaited<ReturnType<typeof enrichBuildingsDetailed>>) => r.outcomes.get('63113|63113_2605_00002');

test('500/57014 puis succès au second essai : trouvé, deux demandes de données, attente courte (1 à 2 s)', async () => {
  const waits: number[] = [];
  let n = 0;
  setFetch((async () => (++n === 1 ? STMT() : new Response(JSON.stringify(ROW), { status: 200 }))) as typeof fetch);
  const r = await enrichBuildingsDetailed([K], { sleep: async (ms) => void waits.push(ms) });
  expect(out(r)?.status).toBe('found');
  expect(n).toBe(2); // deux requêtes de données
  expect(r.requests).toBe(4); // + deux requêtes de liaison
  expect(waits).toHaveLength(1);
  expect(waits[0]).toBeGreaterThanOrEqual(1000);
  expect(waits[0]).toBeLessThanOrEqual(2000);
});

test('500/57014 trois fois : 3 essais au plus (1 + 2), puis « échec » (réessaie), jamais « absent », rien en cache', async () => {
  let n = 0;
  const waits: number[] = [];
  setFetch((async () => (++n, STMT())) as typeof fetch);
  const r = await enrichBuildingsDetailed([K], { sleep: async (ms) => void waits.push(ms) });
  expect(out(r)).toMatchObject({ status: 'failed', rateLimited: false });
  expect(n).toBe(3);
  expect(waits).toHaveLength(2);
  expect(waits.every((w) => w >= 1000 && w <= 2000)).toBe(true);
  setFetch((async () => new Response('[]', { status: 200 })) as typeof fetch);
  expect(out(await enrichBuildingsDetailed([K]))).toEqual({ status: 'absent' }); // l'échec n'a pas été mis en cache
});

test('500/57014 : pas de nouvel essai quand le budget de temps est épuisé', async () => {
  let n = 0;
  setFetch((async () => (++n, STMT())) as typeof fetch);
  const r = await enrichBuildingsDetailed([K], { sleep: async () => {}, budgetMs: 500 });
  expect(out(r)?.status).toBe('failed');
  expect(n).toBe(1);
});

test('500 sans code 57014 (autre erreur serveur) : aucun nouvel essai ; délai dépassé : échec sans nouvel essai ; 4xx : refus', async () => {
  let n = 0;
  setFetch((async () => (++n, new Response('{"message":"boom"}', { status: 500 }))) as typeof fetch);
  expect(out(await enrichBuildingsDetailed([K], { sleep: async () => {} }))?.status).toBe('failed');
  expect(n).toBe(1);
  n = 0;
  setFetch((async () => { n += 1; throw new DOMException('timeout', 'TimeoutError'); }) as typeof fetch);
  expect(out(await enrichBuildingsDetailed([K], { sleep: async () => {} }))).toMatchObject({ status: 'failed', rateLimited: false });
  expect(n).toBe(1);
  setFetch((async () => new Response('{"message":"x"}', { status: 404 })) as typeof fetch);
  expect(out(await enrichBuildingsDetailed([K], { sleep: async () => {} }))).toMatchObject({ status: 'rejected', httpStatus: 404 });
});

test('deux requêtes ciblées : table de liaison par clés d’adresse, puis données par identifiant de bâtiment ET adresse principale', async () => {
  const urls: URL[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    urls.push(u);
    return new Response(
      u.pathname.endsWith('rel_batiment_groupe_adresse')
        ? '[{"cle_interop_adr":"63113_2605_00002","batiment_groupe_id":"bdnb-bg-A"},{"cle_interop_adr":"63113_2605_00002","batiment_groupe_id":"bdnb-bg-B"}]'
        : JSON.stringify(ROW.map((r) => ({ ...r, cle_interop_adr_principale_ban: '63113_2605_00002' }))),
      { status: 200 }
    );
  }) as typeof fetch;
  await enrichBuildingsDetailed([K]);
  expect(urls.map((u) => u.pathname.split('/').pop())).toEqual(['rel_batiment_groupe_adresse', 'batiment_groupe_complet']);
  expect(urls[0].searchParams.get('cle_interop_adr')).toBe('in.(63113_2605_00002)');
  expect(urls[0].searchParams.get('order')).toBe('cle_interop_adr,batiment_groupe_id'); // tri stable pour paginer
  expect(urls[1].searchParams.get('batiment_groupe_id')).toBe('in.(bdnb-bg-A,bdnb-bg-B)');
  expect(urls[1].searchParams.get('cle_interop_adr_principale_ban')).toBe('in.(63113_2605_00002)');
  expect(urls[1].searchParams.has('code_commune_insee')).toBe(false); // plus de filtre sur la commune
  expect(urls[1].searchParams.get('select')).toMatch(/cle_interop_adr_principale_ban$/); // seulement les champs utiles + la clé, pour regrouper
  // Aucun bâtiment rattaché : « absent », une seule requête.
  urls.length = 0;
  clearBdnbCache();
  globalThis.fetch = (async (input: RequestInfo | URL) => { urls.push(new URL(String(input))); return new Response('[]', { status: 200 }); }) as typeof fetch;
  expect(out(await enrichBuildingsDetailed([K]))).toEqual({ status: 'absent' });
  expect(urls).toHaveLength(1);
});

// --- Regroupement des clés : 2 requêtes par lot au lieu de 2 par clé ---
const Tk = (n: number) => ({ codeInsee: '13204', identifiantBan: `13204_${n}_00001` });
const kOf = (n: number) => `13204|13204_${n}_00001`;
const batimentsDe = (keys: string[]) => keys.map((k) => ({ ...LIGNE, batiment_groupe_id: `bg-${k}`, cle_interop_adr_principale_ban: k, annee_construction: 1900 + Number(k.split('_')[1]) % 100 }));

test('regroupement : 25 clés = 5 lots de 5 = 10 requêtes (au lieu de 50), un bâtiment par clé, chaque lot dans une requête à clés multiples', async () => {
  const targets = Array.from({ length: 25 }, (_, i) => Tk(100 + i));
  const r = await enrichBuildingsDetailed(targets, { concurrency: 1 });
  expect(r.requests).toBe(10);
  expect(http.filter((h) => h.step === 'rel')).toHaveLength(5);
  expect(http.filter((h) => h.step === 'data')).toHaveLength(5);
  expect(http.filter((h) => h.step === 'rel').map((h) => h.keys.length)).toEqual([5, 5, 5, 5, 5]);
  for (const t of targets) expect(r.outcomes.get(targetKeyOf(t))?.status).toBe('found');
  expect(calls).toHaveLength(25); // chaque clé demandée une seule fois
});
const targetKeyOf = (t: { codeInsee: string; identifiantBan: string }) => `${t.codeInsee}|${t.identifiantBan}`;

test('regroupement : un lot (5 clés) en 57014 est réessayé (2 fois) ; si l’échec persiste, seules ses clés sont « échec », les autres lots sont affichés', async () => {
  const bad = new Set(Array.from({ length: 5 }, (_, i) => `13204_${200 + i}_00001`)); // le 1er lot (clés 200 à 204)
  let badTries = 0;
  setFetch((async (input: RequestInfo | URL) => {
    const keys = dataKeysOf(input);
    if (keys.some((k) => bad.has(k))) { badTries += 1; return STMT(); }
    return new Response(JSON.stringify(batimentsDe(keys)), { status: 200 });
  }) as typeof fetch);
  const targets = Array.from({ length: 10 }, (_, i) => Tk(200 + i));
  const r = await enrichBuildingsDetailed(targets, { concurrency: 1, sleep: async () => {} });
  expect(badTries).toBe(3); // 1 essai + 2 nouveaux essais, pour le lot entier
  for (let i = 0; i < 5; i++) expect(r.outcomes.get(kOf(200 + i)), String(i)).toMatchObject({ status: 'failed', rateLimited: false });
  for (let i = 5; i < 10; i++) expect(r.outcomes.get(kOf(200 + i))?.status, String(i)).toBe('found');
  // Les échecs ne sont pas en cache : un nouveau clic reprend le lot seul (les clés trouvées ne sont pas redemandées).
  http = [];
  setFetch((async (input: RequestInfo | URL) => new Response(JSON.stringify(batimentsDe(dataKeysOf(input))), { status: 200 })) as typeof fetch);
  const again = await enrichBuildingsDetailed(targets, { concurrency: 1 });
  expect(again.requests).toBe(2);
  expect(http.filter((h) => h.step === 'data').flatMap((h) => h.keys).sort()).toEqual([...bad].sort());
  for (const t of targets) expect(again.outcomes.get(targetKeyOf(t))?.status).toBe('found');
});

test('regroupement : 57014 puis succès au 2e essai du lot : tous les bâtiments trouvés, 2 requêtes de données', async () => {
  let n = 0;
  setFetch((async (input: RequestInfo | URL) => (++n === 1 ? STMT() : new Response(JSON.stringify(batimentsDe(dataKeysOf(input))), { status: 200 }))) as typeof fetch);
  const r = await enrichBuildingsDetailed([Tk(300), Tk(301), Tk(302)], { sleep: async () => {} });
  for (const k of [300, 301, 302]) expect(r.outcomes.get(kOf(k))?.status).toBe('found');
  expect(http.filter((h) => h.step === 'data')).toHaveLength(2);
});

test('regroupement : une clé sans bâtiment est « absent » sans gêner les autres ; elle est mise en cache (pas redemandée)', async () => {
  setFetch((async (input: RequestInfo | URL) => new Response(JSON.stringify(batimentsDe(dataKeysOf(input).filter((k) => !k.startsWith('13204_401_')))), { status: 200 })) as typeof fetch);
  const r = await enrichBuildingsDetailed([Tk(400), Tk(401), Tk(402)]);
  expect(r.outcomes.get(kOf(400))?.status).toBe('found');
  expect(r.outcomes.get(kOf(401))).toEqual({ status: 'absent' });
  expect(r.outcomes.get(kOf(402))?.status).toBe('found');
  expect(r.requests).toBe(2);
  expect((await enrichBuildingsDetailed([Tk(400), Tk(401), Tk(402)])).requests).toBe(0); // bâtiments trouvés ET absence : cache
});

test('regroupement : aucune clé du lot n’a de bâtiment rattaché → une seule requête (la liaison), toutes « absent »', async () => {
  globalThis.fetch = (async () => new Response('[]', { status: 200 })) as typeof fetch;
  const r = await enrichBuildingsDetailed([Tk(410), Tk(411), Tk(412)]);
  expect(r.requests).toBe(1);
  for (const k of [410, 411, 412]) expect(r.outcomes.get(kOf(k))).toEqual({ status: 'absent' });
});

test('regroupement : clés en double (même clé, même lot) dédoublonnées ; la clé n’est envoyée qu’une fois', async () => {
  const r = await enrichBuildingsDetailed([Tk(500), Tk(501), Tk(500), Tk(501), Tk(500)]);
  expect(http.find((h) => h.step === 'rel')?.keys).toEqual(['13204_500_00001', '13204_501_00001']);
  expect(calls.sort()).toEqual(['13204_500_00001', '13204_501_00001']);
  expect(r.outcomes.size).toBe(2);
  expect(r.requests).toBe(2);
});

test('plafond de 10 lignes par réponse : la lecture est paginée (offset par 10, tri stable) jusqu’à une page incomplète', async () => {
  // Une clé qui a 15 bâtiments : l'API rend 10 lignes puis 5 ; les deux pages sont lues, le bâtiment choisi est celui de plus grande emprise.
  const KEY = '13204_600_00001';
  const all = Array.from({ length: 15 }, (_, i) => ({ ...LIGNE, batiment_groupe_id: `bg-${KEY}-${i}`, cle_interop_adr_principale_ban: KEY, surface_emprise_sol: i === 12 ? 999 : 100 + i, usage_principal_bdnb_open: i === 12 ? 'Résidentiel individuel' : 'Résidentiel collectif' }));
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const offset = Number(u.searchParams.get('offset') ?? 0);
    const rows = u.pathname.endsWith('rel_batiment_groupe_adresse') ? all.map((r) => ({ cle_interop_adr: KEY, batiment_groupe_id: r.batiment_groupe_id })) : all;
    http.push({ step: u.pathname.endsWith('rel_batiment_groupe_adresse') ? 'rel' : 'data', keys: [KEY], offset, url: String(input) });
    return new Response(JSON.stringify(rows.slice(offset, offset + 10)), { status: 200 });
  }) as typeof fetch;
  const r = await enrichBuildingsDetailed([Tk(600)], { typeBien: 'maison' });
  expect(r.outcomes.get(kOf(600))).toMatchObject({ status: 'found', value: { batimentGroupeId: `bg-${KEY}-12` } });
  expect(http.map((h) => `${h.step}@${h.offset}`)).toEqual(['rel@0', 'rel@10', 'data@0', 'data@10']);
  expect(r.requests).toBe(4);
});

test('regroupement : un lot refusé par un 4xx est repris clé par clé (la clé fautive seule est « refusée »)', async () => {
  setFetch((async (input: RequestInfo | URL) => {
    const keys = dataKeysOf(input);
    if (keys.includes('13204_701_00001')) return new Response('{"message":"x"}', { status: 422 });
    return new Response(JSON.stringify(batimentsDe(keys)), { status: 200 });
  }) as typeof fetch);
  const r = await enrichBuildingsDetailed([Tk(700), Tk(701), Tk(702)], { concurrency: 1 });
  expect(r.outcomes.get(kOf(700))?.status).toBe('found');
  expect(r.outcomes.get(kOf(701))).toMatchObject({ status: 'rejected', httpStatus: 422 });
  expect(r.outcomes.get(kOf(702))?.status).toBe('found');
});
