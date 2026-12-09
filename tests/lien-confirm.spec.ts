import { test, expect, type Browser, type Page } from '@playwright/test';

// Lien de connexion indépendant du navigateur : /auth/confirm?token_hash=…&type=email&next=…
// (la route du modèle d'e-mail Supabase). Faux backend complet (tests/fixtures/mock-backend.cjs) :
// jeton « valide-… » à usage unique, /__stats compte les validations côté serveur.

const MOCK = 'http://127.0.0.1:4010';
const DRAFT_KEY = 'ouestcebien:recherche-draft';
const ANSWERS = {
  conso: '177', ges: '29', etage: '5', codesPostaux: ['13004'], chercherToutMarseille: false, surfaceApprox: '', surfaceTolerancePct: '15',
  nbNiveauMax: '', nbLotsMin: '', nbLotsMax: '', anneeConstruction: '', dateDpe: '', listingUrl: '', listingAgence: '', listingPrix: '', notes: '',
};
const DRAFT = { raw: '', parsed: { conso: 177, ges: 29, etage: 5, arrondissement: '13004', confidence: 1 }, resume: { answers: ANSWERS } };
const NEXT = '/recherche?rc=177&rg=29&rz=13004&re=5';
const hash = () => `valide-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}abcdef`;
const verifications = async (page: Page, tokenHash: string) => ((await (await page.request.get(`${MOCK}/__stats?hash=${tokenHash}`)).json()) as { count: number }).count;

/** Lien tel que le construit le modèle d'e-mail : {{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email. */
const link = (redirectTo: string, tokenHash: string, type = 'email') => `${redirectTo}&token_hash=${tokenHash}&type=${type}`;

/** Contexte A : lance la recherche sans session, demande le lien. Renvoie le `redirect_to` envoyé à Supabase. */
async function requestLinkFromA(browser: Browser) {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await a.goto('/recherche'); // préchauffe (dev)
  await a.goto('/mentions-legales');
  await a.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, DRAFT]);
  await a.goto('/recherche');
  await a.getByRole('button', { name: 'Voir les résultats' }).click();
  await a.waitForURL(/\/login\?/);
  let redirectTo = '';
  await a.route('**/auth/v1/otp**', (route) => {
    redirectTo = new URL(route.request().url()).searchParams.get('redirect_to') ?? '';
    return route.fallback();
  });
  await a.locator('#email').fill('visiteur@example.com');
  await a.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect(a.getByTestId('login-sent')).toBeVisible();
  return { redirectTo, a, ctx };
}

async function slowSearch(page: Page) {
  await page.route('**/api/queries', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((r) => setTimeout(r, 1500));
    return route.fallback();
  });
}

test('A demande le lien ; B (autre navigateur) l’ouvre : confirmation, clic, reprise puis bienvenue unique', async ({ browser }) => {
  const { redirectTo } = await requestLinkFromA(browser);
  // L'adresse de retour pointe vers /auth/confirm et porte les critères (et rien de personnel).
  expect(redirectTo).toMatch(/\/auth\/confirm\?next=/);
  expect(new URL(redirectTo).searchParams.get('next')).toBe(NEXT);
  expect(redirectTo).not.toMatch(/visiteur|@/);

  const ctxB = await browser.newContext(); // aucun stockage de A, aucun cookie PKCE
  const b = await ctxB.newPage();
  await b.goto('/login'); // préchauffe
  const th = hash();
  await b.goto(link(redirectTo, th));
  await expect(b.getByTestId('confirm-page')).toBeVisible();
  await expect(b.getByRole('heading', { name: 'Confirme ta connexion' })).toBeVisible();
  // Le simple chargement (et un rechargement) ne consomme pas le jeton.
  await b.reload();
  await expect(b.getByTestId('confirm-page')).toBeVisible();
  expect(await verifications(b, th)).toBe(0);

  await slowSearch(b);
  await b.getByRole('button', { name: 'Me connecter' }).click();
  await expect(b.getByTestId('reprise-screen')).toBeVisible();
  await expect(b.getByRole('heading', { name: 'Te voilà connecté !' })).toBeVisible();
  await expect(b.getByTestId('reprise-recap')).toContainText('177 kWh/m²/an · 29 kg CO₂/m²/an · Marseille 4e');
  await b.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await expect(b.getByTestId('welcome-banner')).toBeVisible();
  expect(await verifications(b, th)).toBe(1);
  await b.reload();
  await expect(b.getByTestId('welcome-banner')).toHaveCount(0);
  await ctxB.close();
});

test('lien déjà utilisé : message clair, « Recevoir un nouveau lien » conserve les critères', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  const used = `/auth/confirm?next=${encodeURIComponent(NEXT)}&token_hash=${hash()}&type=email`;
  await page.goto(used);
  await page.getByRole('button', { name: 'Me connecter' }).click();
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  // Deuxième ouverture du même lien (autre navigateur) : le jeton est consommé.
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(used);
  await p2.getByRole('button', { name: 'Me connecter' }).click();
  await expect(p2.getByTestId('confirm-error')).toContainText('Il a expiré ou a déjà été utilisé.');
  const retry = p2.getByRole('link', { name: 'Recevoir un nouveau lien' });
  await expect(retry).toBeVisible();
  const href = new URL((await retry.getAttribute('href'))!, 'http://x');
  expect(href.pathname).toBe('/login');
  expect(href.searchParams.get('next')).toBe(NEXT);
  await retry.click();
  await p2.waitForURL(/\/login\?next=/);
  await expect(p2.locator('#email')).toBeVisible();
  await ctx.close();
  await ctx2.close();
});

test('token_hash invalide ou type refusé : page d’erreur, rien n’est validé', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  const probe = hash();
  // Forme invalide / type refusé (recovery) / paramètres absents : erreur « pas valide », aucun appel.
  for (const q of ['token_hash=%3Cscript%3E&type=email', `token_hash=${probe}&type=recovery`, `token_hash=${probe}`, 'type=email']) {
    await page.goto(`/auth/confirm?${q.replace('PROBE', probe)}&next=${encodeURIComponent(NEXT)}`);
    await expect(page.getByTestId('confirm-error')).toContainText('Ce lien n’est pas valide.');
    await expect(page.getByRole('button', { name: 'Me connecter' })).toHaveCount(0);
  }
  expect(await verifications(page, probe)).toBe(0);
  // Jeton de bonne forme mais inconnu du serveur : refusé au clic.
  await page.goto(`/auth/confirm?token_hash=inconnu-0123456789abcdef&type=email&next=${encodeURIComponent(NEXT)}`);
  await page.getByRole('button', { name: 'Me connecter' }).click();
  await expect(page.getByTestId('confirm-error')).toContainText('Il a expiré ou a déjà été utilisé.');
  expect(new URL(page.url()).pathname).toBe('/auth/confirm');
  await ctx.close();
});

test('next falsifié : adresse externe refusée, critères hors bornes ou champ inconnu écartés', async ({ browser }) => {
  // Adresse externe (3 formes) : on reste sur le site, jamais de redirection externe.
  for (const evil of ['//evil.example/recherche?rc=177&rg=29', 'https://evil.example/', '/\\evil.example']) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.goto(`/auth/confirm?token_hash=${hash()}&type=email&next=${encodeURIComponent(evil)}`);
    await page.getByRole('button', { name: 'Me connecter' }).click();
    await page.waitForURL((u) => u.hostname === 'localhost' && u.pathname === '/');
    expect(new URL(page.url()).hostname).toBe('localhost');
    await ctx.close();
  }
  // Critères hors bornes : comportement actuel (accueil « Te voilà connecté ! »).
  for (const crit of ['rc=9999&rg=29&rz=13004', 'rc=177&rg=29&rz=13099', 'rc=177&rc=178&rg=29']) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.goto(`/auth/confirm?token_hash=${hash()}&type=email&next=${encodeURIComponent(`/recherche?${crit}`)}`);
    await page.getByRole('button', { name: 'Me connecter' }).click();
    await page.waitForURL((u) => u.pathname === '/');
    await expect(page.getByTestId('home-connected')).toBeVisible();
    await ctx.close();
  }
  // Champ inconnu : ignoré, la recherche est reprise avec les seuls critères valides.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.goto(`/auth/confirm?token_hash=${hash()}&type=email&next=${encodeURIComponent('/recherche?rc=177&rg=29&rz=13004&evil=1&email=a@b.fr')}`);
  await page.getByRole('button', { name: 'Me connecter' }).click();
  await page.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await ctx.close();
});

test('code saisi dans l’onglet d’origine : toujours fonctionnel (reprise puis bienvenue)', async ({ browser }) => {
  const { a } = await requestLinkFromA(browser);
  await expect(a.locator('#code')).toBeVisible();
  await a.locator('#code-email').fill('visiteur@example.com');
  await a.locator('#code').fill('123456');
  await a.getByRole('button', { name: 'Me connecter avec le code' }).click();
  await a.waitForURL(/\/shortlist\//, { timeout: 30_000 });
  await expect(a.getByTestId('welcome-banner')).toBeVisible();
});
