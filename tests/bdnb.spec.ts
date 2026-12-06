import { test, expect } from '@playwright/test';
import { enrichBuildings, hasHouseNumber, clearBdnbCache, BDNB_ENRICHMENT_LIMIT } from '../lib/bdnb';

// Quota BDNB : moins d'appels par recherche. fetch est remplacé par un
// compteur (aucun appel réseau réel).

const realFetch = globalThis.fetch;
let calls: string[] = [];

test.beforeEach(() => {
  clearBdnbCache();
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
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
  }) as typeof fetch;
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
  globalThis.fetch = (async (input: RequestInfo | URL) => {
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
  }) as typeof fetch;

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
  globalThis.fetch = (async () => {
    attempts += 1;
    return attempts === 1 ? new Response('', { status: 504 }) : new Response('[]', { status: 200 });
  }) as typeof fetch;
  const target = [{ codeInsee: '13204', identifiantBan: '13204_8_00001' }];
  expect(await enrichBuildings(target)).toEqual([null]);
  expect(await enrichBuildings(target)).toEqual([null]);
  expect(attempts).toBe(2);
});
