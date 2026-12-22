import { test, expect } from '@playwright/test';
import { estOutreMer, zoneOutreMer } from '../lib/outre-mer';
import { COPY } from '../lib/copy';
import { enrichBuildingsDetailed, setBdnbReserver, clearBdnbCache, targetKey } from '../lib/bdnb';
import { planEnrichment } from '../lib/enrich-plan';
import type { Candidate } from '../types/dpe';

// Couverture outre-mer : helper unique, BDNB évitée (aucun appel, aucun compteur), textes. Données inventées.

test.describe('estOutreMer', () => {
  test('codes postaux et INSEE d’outre-mer : vrai', () => {
    for (const c of ['97411', '97200', '97600', '98800', '97100', '97300', '98714']) expect(estOutreMer(c), c).toBe(true);
  });
  test('France hexagonale, Corse, chaînes invalides : faux', () => {
    for (const c of ['13001', '75015', '20000', '2A004', '2B033', '20090', '97', '971', '9741', '974111', '97 411', '97A11', '', ' 97411', '97411 ', '9x411']) expect(estOutreMer(c), JSON.stringify(c)).toBe(false);
    for (const c of [null, undefined, 97411, {}, []]) expect(estOutreMer(c as unknown), String(c)).toBe(false);
  });
  test('zoneOutreMer : au moins un code', () => {
    expect(zoneOutreMer(['13004', '97200'])).toBe(true);
    expect(zoneOutreMer(['13004', '2A004'])).toBe(false);
    expect(zoneOutreMer([])).toBe(false);
    expect(zoneOutreMer(null)).toBe(false);
  });
});

function cand(id: string, identifiantBan: string): Candidate {
  return { id, identifiantBan, bdnbEnrichedAt: null, conso: 150, ges: 20, surfaceHabitable: null, dateDpe: null, codePostal: identifiantBan.startsWith('97') ? '97200' : '13004' } as unknown as Candidate;
}
const SQ = { consoEpMin: 150, emissionGesMin: 20, surfaceMin: null, surfaceMax: null, etageMin: null, dateDpe: null, anneeConstruction: null } as never;

test.describe('BDNB évitée en outre-mer', () => {
  const realFetch = globalThis.fetch;
  let urls: string[] = [];
  let reservations = 0;
  test.beforeEach(() => {
    urls = [];
    reservations = 0;
    clearBdnbCache();
    setBdnbReserver(async () => {
      reservations += 1;
      return { ok: true } as never;
    });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response('[]', { status: 200 });
    }) as typeof fetch;
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
    setBdnbReserver(null);
  });

  test('commune d’outre-mer : aucun appel BDNB, aucune réservation de compteur global, issue « indisponible »', async () => {
    const r = await enrichBuildingsDetailed([
      { codeInsee: '97209', identifiantBan: '97209_0001_00001' },
      { codeInsee: '97411', identifiantBan: '97411_0002_00004' },
    ]);
    expect(urls).toEqual([]);
    expect(reservations).toBe(0);
    expect(r.requests).toBe(0);
    expect(r.outcomes.get(targetKey({ codeInsee: '97209', identifiantBan: '97209_0001_00001' }))).toEqual({ status: 'unavailable' });
    expect(r.outcomes.get(targetKey({ codeInsee: '97411', identifiantBan: '97411_0002_00004' }))).toEqual({ status: 'unavailable' });
    expect(r.plafondGlobal).toBeNull();
  });

  test('régression France hexagonale : la BDNB est interrogée et le compteur réservé comme avant', async () => {
    const r = await enrichBuildingsDetailed([{ codeInsee: '13204', identifiantBan: '13204_1262_00025' }]);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith('https://api.bdnb.io/'))).toBe(true);
    expect(reservations).toBeGreaterThan(0);
    expect(r.outcomes.get(targetKey({ codeInsee: '13204', identifiantBan: '13204_1262_00025' }))?.status).not.toBe('unavailable');
  });

  test('plan d’affinage : outre-mer = aucune cible et « territoire indisponible » ; France hexagonale inchangée', () => {
    const om = planEnrichment(SQ, [cand('a', '97209_0001_00001')]);
    expect(om.targets).toEqual([]);
    expect(om.territoireIndisponible).toBe(true);
    expect(om.candidateIdsByKey.size).toBe(0);
    const one = planEnrichment(SQ, [cand('a', '97209_0001_00001')], { candidateId: 'a' });
    expect(one.targets).toEqual([]);
    expect(one.territoireIndisponible).toBe(true);
    const metro = planEnrichment(SQ, [cand('b', '13204_1262_00025')]);
    expect(metro.targets).toEqual([{ codeInsee: '13204', identifiantBan: '13204_1262_00025' }]);
    expect(metro.territoireIndisponible).toBe(false);
    const mixte = planEnrichment(SQ, [cand('a', '97209_0001_00001'), cand('b', '13204_1262_00025')]);
    expect(mixte.targets.map((t) => t.codeInsee)).toEqual(['13204']);
  });
});

test('textes : encart, affinage, aucun résultat, carte, couverture', () => {
  expect(COPY.outreMer.encart).toContain('Bien situé en outre-mer : la couverture n\'est pas encore validée.');
  expect(COPY.outreMer.aucunResultat).toBe("En outre-mer, les DPE publiés sont encore peu nombreux : l'absence de résultat ne signifie pas que le bien n'existe pas.");
  expect(COPY.results.mapUnavailable).toBe("La carte ne peut pas placer ces adresses pour l'instant.");
  expect(COPY.home.couverture).toContain('France hexagonale');
});

test('accueil : la phrase de couverture est dans la section « Comment ça marche »', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#comment-ca-marche').getByTestId('home-couverture')).toHaveText("Couverture actuelle : France hexagonale. L'outre-mer est en cours de test.");
});

test('« Comment ça marche » : la phrase de couverture (France hexagonale) est affichée', async ({ page }) => {
  await page.goto('/comment-ca-marche');
  await expect(page.getByTestId('comment-couverture')).toHaveText(COPY.home.couverture);
});
