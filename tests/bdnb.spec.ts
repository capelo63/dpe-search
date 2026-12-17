import { test, expect } from '@playwright/test';
import { enrichBuildings, enrichBuildingsDetailed, hasHouseNumber, inseeFromIdentifiantBan, clearBdnbCache, BDNB_ENRICHMENT_LIMIT } from '../lib/bdnb';
import { planEnrichment } from '../lib/enrich-plan';
import type { Candidate } from '../types/dpe';

/**
 * Remplace fetch : l'étape 1 de lib/bdnb.ts (table de liaison adresse → bâtiment) est servie ici, le reste par `inner`,
 * qui ne voit donc que les requêtes de données du bâtiment (une par clé et par essai).
 */
function setFetch(inner: typeof fetch): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith('/rel_batiment_groupe_adresse')) {
      return new Response(JSON.stringify([{ batiment_groupe_id: `bg-${(u.searchParams.get('cle_interop_adr') ?? '').replace(/^eq\./, '')}` }]), { status: 200 });
    }
    return inner(input, init);
  }) as typeof fetch;
}

// Quota BDNB : moins d'appels par recherche. fetch est remplacé par un
// compteur (aucun appel réseau réel).

const realFetch = globalThis.fetch;
let calls: string[] = [];

test.beforeEach(() => {
  clearBdnbCache();
  calls = [];
  setFetch((async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push((url.searchParams.get('cle_interop_adr_principale_ban') ?? '').replace(/^eq\./, ''));
    return new Response(
      JSON.stringify([
        {
          batiment_groupe_id: 'bg',
          libelle_adr_principale_ban: 'x',
          hauteur_mean: null,
          annee_construction: 1900,
          nb_log: 5,
          nb_log_rnc: null,
          nb_niveau: 3,
          surface_emprise_sol: null,
          classe_bilan_dpe: null,
        },
      ]),
      { status: 200 }
    );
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
    const key = new URL(String(input)).searchParams.get('cle_interop_adr_principale_ban') ?? '';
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
    stats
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
const cleOf = (input: RequestInfo | URL) => (new URL(String(input)).searchParams.get('cle_interop_adr_principale_ban') ?? '').replace(/^eq\./, '');
const T = (n: number) => ({ codeInsee: '13204', identifiantBan: `13204_${n}_00001` });

test('429 : nouvel essai après le délai demandé (Retry-After), puis succès ; les attentes sont celles de l’API', async () => {
  const waits: number[] = [];
  let n = 0;
  setFetch((async () => (++n === 1 ? new Response('quota', { status: 429, headers: { 'Retry-After': '2' } }) : new Response(JSON.stringify(ROW), { status: 200 }))) as typeof fetch);
  const r = await enrichBuildingsDetailed([T(1)], { sleep: async (ms) => void waits.push(ms) });
  expect(r.outcomes.get('13204|13204_1_00001')?.status).toBe('found');
  expect(r.requests).toBe(2);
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
  const r = await enrichBuildingsDetailed([T(1), T(2), T(3), T(4)], { sleep: async (ms) => void waits.push(ms), retryDelayMs: 100, concurrency: 1, maxRetries: 2 });
  expect(waits).toEqual([100, 200]); // espacés
  expect(seen.filter((k) => k === '13204_1_00001')).toHaveLength(3); // 1 essai + 2 nouveaux essais
  expect(seen.filter((k) => k !== '13204_1_00001')).toHaveLength(0); // les autres clés ne sont pas envoyées
  expect(r.rateLimited).toBe(true);
  expect(r.requests).toBe(3);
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
  expect(q.get('cle_interop_adr')).toBe(`eq.${id}`);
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
  expect(n).toBe(2);
  expect(r.requests).toBe(2);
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

test('deux requêtes ciblées : table de liaison par clé d’adresse, puis données par identifiant de bâtiment ET adresse principale', async () => {
  const urls: URL[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    urls.push(u);
    return new Response(u.pathname.endsWith('rel_batiment_groupe_adresse') ? '[{"batiment_groupe_id":"bdnb-bg-A"},{"batiment_groupe_id":"bdnb-bg-B"}]' : JSON.stringify(ROW), { status: 200 });
  }) as typeof fetch;
  await enrichBuildingsDetailed([K]);
  expect(urls.map((u) => u.pathname.split('/').pop())).toEqual(['rel_batiment_groupe_adresse', 'batiment_groupe_complet']);
  expect(urls[0].searchParams.get('cle_interop_adr')).toBe('eq.63113_2605_00002');
  expect(urls[1].searchParams.get('batiment_groupe_id')).toBe('in.(bdnb-bg-A,bdnb-bg-B)');
  expect(urls[1].searchParams.get('cle_interop_adr_principale_ban')).toBe('eq.63113_2605_00002');
  expect(urls[1].searchParams.has('code_commune_insee')).toBe(false); // plus de filtre sur la commune
  expect(urls[1].searchParams.get('select')).not.toMatch(/cle_interop/); // seulement les champs utilisés
  // Aucun bâtiment rattaché : « absent », une seule requête.
  urls.length = 0;
  clearBdnbCache();
  globalThis.fetch = (async (input: RequestInfo | URL) => { urls.push(new URL(String(input))); return new Response('[]', { status: 200 }); }) as typeof fetch;
  expect(out(await enrichBuildingsDetailed([K]))).toEqual({ status: 'absent' });
  expect(urls).toHaveLength(1);
});
