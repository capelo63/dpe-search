import { test, expect, type Page } from '@playwright/test';

// Titre et sous-titre des résultats, sur le faux backend (même session simulée que resultats.spec.ts).
// Règles (docs/ui-notes.md) : le décompte porte sur les adresses AFFICHÉES du meilleur niveau (après
// « Affiner les filtres » et « Écarter ») ; l'arrondissement n'est ajouté que si ≥ 90 % d'entre elles y sont.

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-titre', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
async function createQuery(page: Page, payload: Record<string, unknown>) {
  let res = await page.request.post('/api/queries', { data: payload });
  for (let i = 0; i < 3 && res.status() === 404; i++) {
    await page.waitForTimeout(1500);
    res = await page.request.post('/api/queries', { data: payload });
  }
  return { status: res.status(), body: await res.json() };
}
async function head(page: Page) {
  const text = async (id: string) => ((await page.locator(`[data-testid="${id}"]`).count()) ? (await page.locator(`[data-testid="${id}"]`).innerText()).replace(/\s+/g, ' ') : null);
  const badges = await page.locator('[data-testid="confidence-badge"]').allInnerTexts();
  const niveaux: Record<string, number> = {};
  badges.forEach((b) => (niveaux[b] = (niveaux[b] ?? 0) + 1));
  const out = { h1: await page.getByRole('heading', { level: 1 }).innerText(), sousTitre: await text('results-subtitle'), bandeau: await text('too-many-banner'), niveaux, cartes: badges.length };
  return out;
}
const SURF = { surfaceApprox: 55, surfaceTolerancePct: 15 };

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('exemple 1 : 130 adresses trouvées, 3 « Très probable » dans le 3e', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 199, emissionGes: 20, codesPostaux: ['13003'], surfaceApprox: 60, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}?total=${body.totalAddresses}`);
  const o = await head(page);
  // Sous-titre fondé sur les 3 « Très probable » (tous dans le 3e = 100 % ≥ 90 %), plus sur les 100 adresses.
  expect(o).toMatchObject({ h1: 'Le bien is in the quartier !', sousTitre: 'Marseille 3e · 3 adresses très probables', niveaux: { 'Très probable': 3, 'Peu probable': 97 }, cartes: 100 });
  await expect(page.locator('[data-testid="limit-notice"]')).toHaveText('100 meilleures adresses sur 130');
});
test('exemple 2 : 79 adresses dont 2 à la bonne surface', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 181, emissionGes: 33, codesPostaux: ['13004', '13005', '13001'], ...SURF });
  await page.goto(`/shortlist/${body.queryId}`);
  const o = await head(page);
  expect(o).toMatchObject({ h1: 'Le bien is in the quartier !', sousTitre: 'Marseille 4e · 2 adresses très probables', niveaux: { 'Très probable': 2, 'Peu probable': 77 }, cartes: 79 });
});
test('exemple 3 : 100 adresses réparties 70/20/10 sur 3 arrondissements', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 182, emissionGes: 33, codesPostaux: ['13004', '13005', '13001'], ...SURF });
  await page.goto(`/shortlist/${body.queryId}`);
  const o = await head(page);
  // 24 « Possible » (> 3) : titre « N adresses possibles » et bandeau inchangés ; ces 24 adresses sont réparties
  // sur 3 arrondissements, aucun n'atteint 90 % : pas d'arrondissement.
  expect(o).toMatchObject({ h1: '24 adresses possibles', sousTitre: null, niveaux: { Possible: 24, 'Peu probable': 76 }, cartes: 100 });
  expect(o.bandeau).toBe("24 adresses correspondent à tes critères. Ajoute la date du DPE, l'année ou l'étage pour les départager.");
});
test('exemple 4 : 91 adresses sur 100 dans le même arrondissement (seuil)', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 183, emissionGes: 34, codesPostaux: ['13004', '13005'], ...SURF });
  await page.goto(`/shortlist/${body.queryId}`);
  const o = await head(page);
  // 91 sur 100 dans le 4e (≥ 90 %) : l'arrondissement seul sous le titre « 100 adresses possibles ».
  expect(o).toMatchObject({ h1: '100 adresses possibles', sousTitre: 'Marseille 4e', niveaux: { Possible: 100 }, cartes: 100 });
  expect(o.bandeau).toContain('100 adresses correspondent à tes critères.');
});
test('exemple 5 : on écarte des adresses, le titre suit', async ({ page }) => {
  await page.route('**/api/candidates/*/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  const { body } = await createQuery(page, { consoEp: 188, emissionGes: 27, codesPostaux: ['13001', '13006', '13008'], ...SURF });
  await page.goto(`/shortlist/${body.queryId}`);
  const attendu = [
    { h1: '6 adresses possibles', sousTitre: null, cartes: 6 },
    { h1: '5 adresses possibles', sousTitre: null, cartes: 5 },
    { h1: '4 adresses possibles', sousTitre: null, cartes: 4 },
    // 3 restantes (≤ 3) : le titre redevient habituel, le bandeau disparaît ; 1er + 6e + 6e : pas d'arrondissement dominant.
    { h1: 'Le bien is in the quartier !', sousTitre: '3 adresses possibles', cartes: 3 },
    // 2 restantes, toutes dans le 1er : arrondissement affiché.
    { h1: 'Le bien is in the quartier !', sousTitre: 'Marseille 1er · 2 adresses possibles', cartes: 2 },
  ];
  expect(await head(page)).toMatchObject(attendu[0]);
  for (const [i, a] of attendu.slice(1).entries()) {
    await page.locator('[data-testid="result-card"]').filter({ hasText: /Boulevard|Avenue/ }).first().getByRole('button', { name: 'Écarter' }).click();
    await expect(page.locator('[data-testid="result-card"]')).toHaveCount(a.cartes);
    const o = await head(page);
    expect(o, `après ${i + 1} adresse(s) écartée(s)`).toMatchObject(a);
    expect(o.bandeau === null, 'bandeau seulement avec le titre « N adresses possibles »').toBe(a.h1 === 'Le bien is in the quartier !');
  }
});
