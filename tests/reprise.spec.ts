import { test, expect, type Page } from '@playwright/test';

// Reprise après connexion : écran de transition, bandeau de bienvenue unique, cas particuliers.
// Même faux backend que resultats.spec.ts (session simulée par cookie, ADEME simulé).

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: `u-${Math.random().toString(36).slice(2)}`, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

const DRAFT_KEY = 'ouestcebien:recherche-draft';
const ANSWERS = {
  conso: '177', ges: '29', etage: '', codesPostaux: ['13004'], chercherToutMarseille: false, surfaceApprox: '', surfaceTolerancePct: '15',
  nbNiveauMax: '', nbLotsMin: '', nbLotsMax: '', anneeConstruction: '', dateDpe: '', listingUrl: '', listingAgence: '', listingPrix: '', notes: '',
};
const RESUME_DRAFT = { raw: '', parsed: { conso: 177, ges: 29, arrondissement: '13004', confidence: 1 }, resume: { answers: ANSWERS } };

async function seed(page: Page, draft: object | null) {
  await page.goto('/mentions-legales');
  await page.evaluate(([k, d]) => {
    if (d) window.sessionStorage.setItem(k as string, JSON.stringify(d));
  }, [DRAFT_KEY, draft]);
}

/** Ralentit POST /api/queries pour laisser le temps d'observer l'écran de transition. */
async function slowSearch(page: Page, ms = 2000) {
  await page.route('**/api/queries', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((r) => setTimeout(r, ms));
    await route.fallback();
  });
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  // Préchauffe la compilation à la demande (next dev).
  await page.goto('/recherche');
  await page.goto('/');
});

test('recherche en attente : écran de transition (sans formulaire), puis résultats avec bienvenue unique', async ({ page }) => {
  await slowSearch(page);
  await seed(page, RESUME_DRAFT);
  await page.goto('/recherche?connecte=1');

  const screen = page.getByTestId('reprise-screen');
  await expect(screen).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Te voilà connecté !' })).toBeVisible();
  await expect(screen).toContainText('On reprend ta recherche là où tu l’avais laissée.');
  await expect(page.getByTestId('reprise-recap')).toContainText('177 kWh/m²/an · 29 kg CO₂/m²/an · Marseille 4e');
  // Aucun champ, aucun bouton « Retour », pas d'écran « Dernière étape ».
  await expect(page.locator('input, textarea, select')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retour' })).toHaveCount(0);
  await expect(page.getByText('Dernière étape')).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Reprise de ta recherche en cours' })).toHaveCount(1);
  // Hauteur stable pendant l'attente.
  const h0 = (await screen.boundingBox())!.height;
  await page.waitForTimeout(600);
  expect(Math.abs((await screen.boundingBox())!.height - h0)).toBeLessThan(2);

  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  const banner = page.getByTestId('welcome-banner');
  await expect(banner).toContainText('Bienvenue sur Where is le bien ? Ta recherche est enregistrée dans ton espace.');
  await expect(banner).not.toContainText(/quota|gratuite/i);
  // Rechargement : plus de message.
  await page.reload();
  await expect(page.getByTestId('welcome-banner')).toHaveCount(0);
});

test('bandeau de bienvenue fermable', async ({ page }) => {
  await seed(page, RESUME_DRAFT);
  await page.goto('/recherche?connecte=1');
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Fermer le message' }).click();
  await expect(page.getByTestId('welcome-banner')).toHaveCount(0);
});

test('connexion sans recherche en attente : accueil avec « Te voilà connecté ! » et zone de dépôt, message unique', async ({ page }) => {
  await seed(page, null);
  await page.goto('/recherche?connecte=1');
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByTestId('home-connected')).toHaveText('Te voilà connecté !');
  await expect(page.getByTestId('capture-dropzone')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(page.getByTestId('home-connected')).toHaveCount(0);
});

test('échec de la reprise : « Dernière étape » avec message clair et « Relancer la recherche »', async ({ page }) => {
  let fail = true;
  await page.route('**/api/queries', async (route) => {
    if (route.request().method() === 'POST' && fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'moteur indisponible' }) });
    return route.fallback();
  });
  await seed(page, RESUME_DRAFT);
  await page.goto('/recherche?connecte=1');
  await expect(page.getByRole('heading', { name: /Dernière étape/ })).toBeVisible();
  await expect(page.getByTestId('reprise-screen')).toHaveCount(0);
  await expect(page.getByText(/La recherche n’a pas pu être relancée/)).toBeVisible();
  const retry = page.getByRole('button', { name: 'Relancer la recherche' });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  // Relance manuelle : pas de bandeau de bienvenue (il appartient à la reprise automatique).
  await expect(page.getByTestId('welcome-banner')).toHaveCount(0);
});

test('déjà connecté qui lance une recherche (sans ?connecte) : parcours inchangé, pas d’écran de transition', async ({ page }) => {
  await seed(page, RESUME_DRAFT);
  await page.goto('/recherche');
  await expect(page.getByRole('heading', { name: /Dernière étape/ })).toBeVisible();
  await expect(page.getByTestId('reprise-screen')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Voir les résultats' })).toBeVisible();
  await page.getByRole('button', { name: 'Voir les résultats' }).click();
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await expect(page.getByTestId('welcome-banner')).toHaveCount(0);
});
