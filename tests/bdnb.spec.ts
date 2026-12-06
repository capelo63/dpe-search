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
