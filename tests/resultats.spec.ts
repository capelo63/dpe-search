import { test, expect, type Page } from '@playwright/test';

// Écran de résultats (/shortlist/[queryId]) contre un FAUX BACKEND
// (tests/fixtures/mock-backend.cjs : API Supabase en mémoire, ADEME et BDNB
// simulés, BDNB répondant toujours 504). Deux types de scénarios :
//  - fixtures statiques lues directement (étage seul, Boisson) ;
//  - parcours réel POST /api/queries -> page résultats, ADEME simulé avec les
//    vraies valeurs du cas Bien'ici, BDNB en panne : la recherche doit
//    aboutir (201, pas de 500), critères BDNB « non vérifiés » et message.
// Le middleware vérifie la session via /auth/v1/user du faux backend ; le
// jeton n'est pas signé (le faux backend ne le contrôle pas).

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u1', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = {
    access_token: jwt,
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: exp,
    user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' },
  };
  // Nom du cookie : sb-<premier label du host Supabase>-auth-token (127.0.0.1 -> "127").
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

async function createQuery(page: Page, payload: Record<string, unknown>) {
  // Premier appel : la route peut encore être en compilation (dev) -> 404 transitoire.
  let res = await page.request.post('/api/queries', { data: payload });
  for (let i = 0; i < 3 && res.status() === 404; i++) {
    await page.waitForTimeout(1500);
    res = await page.request.post('/api/queries', { data: payload });
  }
  const text = await res.text();
  try {
    return { status: res.status(), body: JSON.parse(text) };
  } catch {
    throw new Error(`POST /api/queries : réponse non JSON (HTTP ${res.status()}) : ${text.slice(0, 600)}`);
  }
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('cas Bien\'ici (parcours réel, BDNB en 504) : 3 cartes, « 2 diagnostics », aucun logement ne correspond', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 148,
    emissionGes: 32,
    etage: 0,
    codesPostaux: ['13004'],
    surfaceApprox: 54.98,
    surfaceTolerancePct: 15,
    dateDpe: '2026-05-19',
    anneeConstructionMax: 1950,
  });

  // La recherche aboutit malgré BDNB en 504 : pas de 500, échec compté.
  expect(status).toBe(201);
  expect(body.bdnbFailures).toBeGreaterThanOrEqual(1);
  // 6 lignes ADEME, 2 écartées par la fenêtre de surface (Clemenceau 76,9 m²).
  expect(body.candidateCount).toBe(4);

  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  await expect(page.locator('[data-testid="results-subtitle"]')).toContainText('3 adresses probables');

  // Date et surface saisies, rien ne correspond : dit avant la liste.
  const notice = page.locator('[data-testid="no-match-notice"]');
  await expect(notice).toContainText('Aucun logement ne correspond à cette date.');
  await expect(notice).toContainText('Aucun logement ne correspond à cette surface (±2 %).');
  await expect(notice).toContainText('peu probables');

  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText(['Peu probable', 'Peu probable', 'Peu probable']);

  // Tri : moins de critères contredits d'abord. Deiss (surface, date) et Fissiaux
  // (surface, date) passent avant Roux Prolongé, dont l'année ADEME (1957) contredit
  // aussi l'année saisie (1950) ; Deiss avant Fissiaux à écart de surface plus faible.
  await expect(cards.nth(0)).toContainText('14 Rue Edouard Deiss');
  await expect(cards.nth(1)).toContainText('Impasse Fissiaux');
  await expect(cards.nth(2)).toContainText('Boulevard de Roux Prolonge');
  await expect(cards.nth(2)).toContainText('ce bâtiment : 1957');

  // Les deux DPE de l'Impasse Fissiaux : une seule carte « 2 diagnostics ».
  await expect(cards.nth(1)).toContainText('2 diagnostics');
  await expect(cards.nth(1)).toContainText('2613E0458551H');
  await expect(cards.nth(1)).toContainText('2613E0458515X');
  await expect(cards.nth(1)).toContainText('établi le 17/02/2026');
  await expect(cards.nth(1)).toContainText('63,1 m²');
  await expect(cards.nth(0)).not.toContainText('diagnostics');
  await expect(cards.nth(2)).not.toContainText('diagnostics');

  // Critères contredits affichés ; étage confirmé ; BDNB indisponible -> non vérifié + message.
  await expect(cards.nth(1)).toContainText('Contredit');
  await expect(cards.nth(1)).toContainText('Rez-de-chaussée');
  await expect(page.locator('[data-testid="bdnb-notice"]')).toContainText('n\'ont pas pu être récupérées');
  await expect(cards.nth(0)).toContainText('Non vérifié');

  // La date est corrigeable dans « Affiner les filtres » : le message sur la date disparaît
  // quand elle correspond (ici, le DPE de l'Impasse Fissiaux).
  await page.locator('summary:has-text("Affiner les filtres")').click();
  await page.locator('input[type="date"]').fill('2026-02-17');
  await expect(notice).not.toContainText('cette date');
  await expect(notice).toContainText('cette surface');
});

test('cas Boisson (non-régression, données BDNB présentes) : « Très probable », rien de contredit', async ({ page }) => {
  await page.goto('/shortlist/q-boisson');
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('25 Boulevard Boisson');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(page.locator('[data-testid="no-match-notice"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="bdnb-notice"]')).toHaveCount(0);
  await expect(cards.first()).not.toContainText('Contredit');
  await expect(cards.first()).not.toContainText('Non vérifié');
  await expect(cards.first()).toContainText('Surface 86 m² (±2 %)');
  await expect(cards.first()).toContainText('Construit en 1900');
});

test('cas Boisson (parcours réel, BDNB en 504) : la recherche aboutit, reste « Très probable », critères BDNB non vérifiés + message', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 206,
    emissionGes: 8,
    codesPostaux: ['13004'],
    surfaceApprox: 86,
    surfaceTolerancePct: 15,
    nbNiveauMax: 3,
    nbLotsMin: 10,
    nbLotsMax: 15,
    anneeConstructionMax: 1900,
  });
  expect(status).toBe(201); // jamais 500 quand BDNB est en panne
  expect(body.bdnbFailures).toBe(1);

  await page.goto(`/shortlist/${body.queryId}`);
  const card = page.locator('[data-testid="result-card"]').first();
  await expect(card).toContainText('25 Boulevard Boisson');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable'); // la surface (85,9 m²) est confirmée
  await expect(card).toContainText('Non vérifié');
  await expect(card).toContainText('Immeuble de 3 niveaux max');
  await expect(page.locator('[data-testid="bdnb-notice"]')).toBeVisible();
});

test('étage seul : affiché « confirmé » mais le candidat reste « Possible »', async ({ page }) => {
  await page.goto('/shortlist/q-etage-seul');
  const card = page.locator('[data-testid="result-card"]').first();
  await expect(card).toContainText('Confirmé');
  await expect(card).toContainText('Rez-de-chaussée');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
});
