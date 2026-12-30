import { test, expect, type Page } from '@playwright/test';
import type { CandidateStatus, SearchQuery } from '../types/dpe';

// Non-régression : /historique listait les recherches dont l'id était
// mémorisé dans le localStorage du navigateur (lib/recent-queries.ts,
// supprimé) — faux pour un service avec comptes, un utilisateur connecté
// doit voir TOUTES ses recherches, depuis n'importe quel appareil. La liste
// vient maintenant de GET /api/queries/history (filtré par RLS côté
// serveur), avec pagination et un total calculé en base. On simule ici un
// jeu de données de plus de 20 recherches (37) sans toucher à Supabase, en
// interceptant cette route.

const TOTAL = 37;
const PAGE_SIZE = 20;

function mockQuery(index: number): SearchQuery {
  return {
    id: `11111111-1111-1111-1111-${String(index).padStart(12, '0')}`,
    createdAt: new Date(Date.now() - index * 60_000).toISOString(),
    userId: '00000000-0000-0000-0000-000000000000',
    codePostal: '13001',
    codesPostaux: ['13001'],
    etiquetteDpe: 'C',
    etiquetteGes: 'C',
    consoEpMin: 200,
    consoEpMax: 200,
    emissionGesMin: 8,
    emissionGesMax: 8,
    surfaceMin: null,
    surfaceMax: null,
    etageMin: null,
    etageMax: null,
    nbLotsMin: null,
    nbLotsMax: null,
    nbNiveauMax: null,
    anneeConstruction: null,
    dateDpe: null,
    energieFinaleKwh: null, nbNiveaux: null,
    chercherToutMarseille: false,
    typeBien: null,
    listingUrl: null,
    listingAgence: null,
    notes: null,
  };
}

function mockEntry(index: number) {
  const statusCounts: Partial<Record<CandidateStatus, number>> = { a_verifier: 1 };
  return { query: mockQuery(index), candidateCount: 1, statusCounts };
}

async function mockHistoryRoute(page: Page) {
  await page.route('**/api/queries/history**', async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const limit = Number(url.searchParams.get('limit') ?? String(PAGE_SIZE));
    const entries = Array.from({ length: TOTAL }, (_, i) => mockEntry(i)).slice(offset, offset + limit);
    const hasMore = offset + entries.length < TOTAL;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, total: TOTAL, hasMore }) });
  });
}

test('total et pagination : "Voir plus" charge la suite, le total vient de la base', async ({ page }) => {
  await mockHistoryRoute(page);
  await page.goto('/historique');

  await expect(page.locator(`text=${TOTAL} recherches`)).toBeVisible();
  await expect(page.locator('ul > li')).toHaveCount(PAGE_SIZE);
  await expect(page.locator('button:has-text("Voir plus")')).toBeVisible();

  await page.locator('button:has-text("Voir plus")').click();

  await expect(page.locator('ul > li')).toHaveCount(TOTAL);
  // Toutes les pages chargées : le total affiché ne change pas, le bouton disparaît.
  await expect(page.locator(`text=${TOTAL} recherches`)).toBeVisible();
  await expect(page.locator('button:has-text("Voir plus")')).toHaveCount(0);
});

test('la liste ne dépend pas du localStorage (vide ou rempli de côté)', async ({ page }) => {
  await mockHistoryRoute(page);

  // 1er chargement, localStorage vide.
  await page.goto('/historique');
  await expect(page.locator(`text=${TOTAL} recherches`)).toBeVisible();
  const countWithEmptyStorage = await page.locator('ul > li').count();

  // On y dépose un vieux localStorage d'avant ce correctif (anciennes clés,
  // ids d'une autre recherche) pour vérifier qu'il n'a plus aucune influence.
  await page.evaluate(() => {
    window.localStorage.setItem('dpe-search:recent-queries', JSON.stringify(['some-other-id-1', 'some-other-id-2']));
  });
  await page.reload();
  await expect(page.locator(`text=${TOTAL} recherches`)).toBeVisible();
  const countWithGarbageStorage = await page.locator('ul > li').count();

  expect(countWithGarbageStorage).toBe(countWithEmptyStorage);
  expect(countWithGarbageStorage).toBe(PAGE_SIZE);
});

test('dates identiques à cheval sur une page : aucune recherche dupliquée ni manquante', async ({ page }) => {
  // 4 recherches avec exactement le même created_at, à cheval sur la
  // frontière page 1 / page 2 (offset 20) : simule ce que renvoie
  // GET /api/queries/history une fois trié par (created_at desc, id desc,
  // cf. app/api/queries/history/route.ts) — un ordre total malgré l'égalité
  // des dates, donc jamais de doublon ni de trou entre deux pages.
  const SAME_DATE = new Date().toISOString();
  await page.route('**/api/queries/history**', async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const limit = Number(url.searchParams.get('limit') ?? String(PAGE_SIZE));
    const allEntries = Array.from({ length: TOTAL }, (_, i) => mockEntry(i));
    for (const i of [18, 19, 20, 21]) {
      allEntries[i].query.createdAt = SAME_DATE;
    }
    const entries = allEntries.slice(offset, offset + limit);
    const hasMore = offset + entries.length < TOTAL;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, total: TOTAL, hasMore }) });
  });

  await page.goto('/historique');
  await expect(page.locator(`text=${TOTAL} recherches`)).toBeVisible();
  await page.locator('button:has-text("Voir plus")').click();
  await expect(page.locator('ul > li')).toHaveCount(TOTAL);

  const hrefs = await page.locator('ul > li a').evaluateAll((links) => links.map((l) => l.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(TOTAL);
});

test('lieu et type de bien : libellé de la table des communes, « Tout Marseille » des anciennes recherches conservé', async ({ page }) => {
  const entry = (query: Partial<SearchQuery>, place?: string) => ({ query: { ...mockQuery(0), ...query }, candidateCount: 1, statusCounts: { a_verifier: 1 }, ...(place ? { place } : {}) });
  await page.route('**/api/queries/history**', async (route) => {
    const entries = [
      { ...entry({ id: 'a', codePostal: '75015', codesPostaux: ['75015'], typeBien: 'maison' }, '75015 Paris 15e') },
      { ...entry({ id: 'b', chercherToutMarseille: true, codesPostaux: null }, 'Tout Marseille') },
      { ...entry({ id: 'c', codePostal: '13004', codesPostaux: ['13004', '13005'] }) }, // réponse sans libellé : codes bruts
    ];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, total: 3, hasMore: false }) });
  });
  await page.goto('/historique');
  const rows = page.locator('main li');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('75015 Paris 15e');
  await expect(rows.nth(0)).toContainText('Maison');
  await expect(rows.nth(1)).toContainText('Tout Marseille');
  await expect(rows.nth(2)).toContainText('13004, 13005');
});

test('ligne de comptes : « adresses », « gardée(s) » et « écartée(s) », plus de « confirmé »', async ({ page }) => {
  const entry = (id: string, candidateCount: number, statusCounts: Partial<Record<CandidateStatus, number>>) => ({ query: { ...mockQuery(0), id }, candidateCount, statusCounts });
  await page.route('**/api/queries/history**', async (route) => {
    const entries = [entry('a', 1, { confirme: 1 }), entry('b', 5, { a_verifier: 1, confirme: 2, ecarte: 2 })];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, total: 2, hasMore: false }) });
  });
  await page.goto('/historique');
  const rows = page.locator('main li');
  await expect(rows.nth(0)).toContainText('1 adresse · 1 gardée');
  await expect(rows.nth(1)).toContainText('5 adresses · 1 à vérifier · 2 gardées · 2 écartées');
  await expect(page.locator('main')).not.toContainText(/confirmé|candidat/i);
});
