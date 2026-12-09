import { test, expect, type Browser, type Page } from '@playwright/test';

// Reprise inter-navigateurs : la recherche lancée dans le contexte A est reprise dans le contexte B
// (autre navigateur : ni sessionStorage ni cookie PKCE de A) grâce aux critères portés par `next`.
// Faux backend complet (connexion par code, recherche, résultats) — cf. tests/fixtures/mock-backend.cjs.

const DRAFT_KEY = 'ouestcebien:recherche-draft';
const ANSWERS = {
  conso: '177', ges: '29', etage: '5', codesPostaux: ['13004'], chercherToutMarseille: false, surfaceApprox: '', surfaceTolerancePct: '15',
  nbNiveauMax: '', nbLotsMin: '', nbLotsMax: '', anneeConstruction: '', dateDpe: '', listingUrl: '', listingAgence: '', listingPrix: '', notes: '',
};
const DRAFT = { raw: '', parsed: { conso: 177, ges: 29, etage: 5, arrondissement: '13004', confidence: 1 }, resume: { answers: ANSWERS } };

/** Contexte A : lance la recherche sans session → page de connexion → demande de lien/code ; renvoie l'adresse du lien envoyé. */
async function launchAndRequestCode(browser: Browser): Promise<{ link: string; a: Page }> {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await a.goto('/recherche'); // préchauffe (dev)
  await a.goto('/mentions-legales');
  await a.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, DRAFT]);
  await a.goto('/recherche');
  await a.getByRole('button', { name: 'Voir les résultats' }).click();
  await a.waitForURL(/\/login\?/);
  let link = '';
  await a.route('**/auth/v1/otp**', (route) => {
    link = new URL(route.request().url()).searchParams.get('redirect_to') ?? '';
    return route.fallback();
  });
  await a.locator('#email').fill('visiteur@example.com');
  await a.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect(a.getByTestId('login-sent')).toBeVisible();
  expect(link).toContain('/auth/callback?next=');
  return { link, a };
}

test('A lance la recherche et demande le code ; B ouvre le lien (échec), saisit le code → reprise puis bienvenue unique', async ({ browser }) => {
  const { link } = await launchAndRequestCode(browser);
  // Les critères — et seulement eux — voyagent dans l'adresse de retour.
  const next = new URL(link).searchParams.get('next')!;
  expect(next).toBe('/recherche?rc=177&rg=29&rz=13004&re=5');
  expect(link).not.toMatch(/visiteur|@/);

  // Contexte B : autre navigateur (aucun stockage de A).
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await b.goto('/login'); // préchauffe
  await b.goto(`${link}&code=un-code-pkce`);
  await b.waitForURL(/\/login\?error=callback/);
  // Le paramètre `next` est conservé sur la page de connexion ; message jaune du nouvel autre-navigateur.
  expect(new URL(b.url()).searchParams.get('next')).toBe(next);
  await expect(b.getByTestId('login-callback-error')).toHaveText("Retourne dans l'onglet où tu as lancé ta recherche, ou saisis le code ici pour la retrouver.");
  await expect(b.locator('#code')).toBeVisible();

  // Reprise lente pour observer l'écran de transition.
  await b.route('**/api/queries', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((r) => setTimeout(r, 1500));
    return route.fallback();
  });
  let posted: Record<string, unknown> | null = null;
  b.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/queries')) posted = r.postDataJSON();
  });
  await b.locator('#code-email').fill('visiteur@example.com');
  await b.locator('#code').fill('123456');
  await b.getByRole('button', { name: 'Me connecter avec le code' }).click();

  await expect(b.getByTestId('reprise-screen')).toBeVisible();
  await expect(b.getByRole('heading', { name: 'Te voilà connecté !' })).toBeVisible();
  await expect(b.getByTestId('reprise-recap')).toContainText('177 kWh/m²/an · 29 kg CO₂/m²/an · Marseille 4e');
  await expect(b.locator('input, textarea, select')).toHaveCount(0);
  await b.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  expect(posted).toMatchObject({ consoEp: 177, emissionGes: 29, etage: 5, codesPostaux: ['13004'] });
  await expect(b.getByTestId('welcome-banner')).toBeVisible();
  await b.reload();
  await expect(b.getByTestId('welcome-banner')).toHaveCount(0);
  await ctxB.close();
});

async function loginInFreshBrowser(browser: Browser, url: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login'); // préchauffe
  await page.goto(url);
  await page.locator('#code-email').fill('visiteur@example.com');
  await page.locator('#code').fill('123456');
  await page.getByRole('button', { name: 'Me connecter avec le code' }).click();
  return { ctx, page };
}

test('critères falsifiés dans next (hors bornes, code postal inconnu, doublon, trop long) : comportement actuel, retour à l’accueil', async ({ browser }) => {
  for (const crit of ['rc=9999&rg=29&rz=13004', 'rc=177&rg=29&rz=13099', 'rc=177&rc=178&rg=29', `rc=177&rg=29&rs=${'9'.repeat(400)}`]) {
    const { ctx, page } = await loginInFreshBrowser(browser, `/login?error=callback&next=${encodeURIComponent(`/recherche?${crit}`)}`);
    await page.waitForURL((u) => u.pathname === '/');
    await expect(page.getByTestId('home-connected')).toHaveText('Te voilà connecté !');
    await expect(page.getByTestId('reprise-screen')).toHaveCount(0);
    await ctx.close();
  }
});

test('adresse de retour externe : refusée (retour sur le site, jamais de redirection externe)', async ({ browser }) => {
  for (const evil of ['//evil.example/recherche?rc=177&rg=29', 'https://evil.example/', '/\\evil.example']) {
    const { ctx, page } = await loginInFreshBrowser(browser, `/login?error=callback&next=${encodeURIComponent(evil)}`);
    await page.waitForURL((u) => u.hostname === 'localhost' && u.pathname === '/');
    expect(new URL(page.url()).hostname).toBe('localhost');
    await ctx.close();
  }
});

test('champ inconnu dans next : ignoré, la recherche est reprise avec les seuls critères valides', async ({ browser }) => {
  const { ctx, page } = await loginInFreshBrowser(browser, `/login?error=callback&next=${encodeURIComponent('/recherche?rc=177&rg=29&rz=13004&evil=1&email=a@b.fr')}`);
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await expect(page.getByTestId('welcome-banner')).toBeVisible();
  await ctx.close();
});

test('sans critères dans next : accueil avec « Te voilà connecté ! » (comportement actuel)', async ({ browser }) => {
  const { ctx, page } = await loginInFreshBrowser(browser, '/login?error=callback');
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByTestId('home-connected')).toBeVisible();
  await ctx.close();
});
