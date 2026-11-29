import { test, expect } from '@playwright/test';

// Non-régression : "/" doit être consultable par un visiteur déconnecté
// (plus de redirection vers /login), mais l'envoi de la recherche depuis le
// formulaire "colle l'annonce" doit toujours exiger une session — avec le
// brouillon conservé pour être repris après connexion (cf.
// lib/supabase-middleware.ts, components/HomeHero.tsx).

const DRAFT_KEY = 'ouestcebien:recherche-draft';

const ANNONCE = `Bel appartement traversant au 2e étage d'une résidence calme.
DPE : conso 296 kWh/m²/an, émissions 54 kg CO2/m²/an.
Surface 72 m², Marseille 8e.`;

test('visiteur déconnecté sur / : pas de redirection, la page s\'affiche', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText("On la retrouve");
  // En-tête : "Comment ça marche" + "Connexion", jamais "Mes recherches".
  await expect(page.locator('header a[href="/login"]')).toBeVisible();
  await expect(page.locator('header a[href="/historique"]')).toHaveCount(0);
});

test('visiteur déconnecté : "Trouver l\'adresse" sauvegarde le brouillon et redirige vers /login', async ({ page }) => {
  // Préchauffe la compilation à la demande de /login (next dev) : sans ça,
  // la 1ère compilation déclenchée par la navigation du clic entre en
  // course avec le Fast Refresh et peut annuler la navigation en cours.
  await page.goto('/login');
  await page.goto('/');

  await page.locator('#annonce').fill(ANNONCE);
  await page.locator('button:has-text("Trouver l\'adresse")').click();

  await page.waitForURL(/\/login\?/);
  const url = new URL(page.url());
  expect(url.pathname).toBe('/login');
  expect(url.searchParams.get('next')).toBe('/recherche');
  expect(url.searchParams.get('message')).toBe('Connecte-toi pour lancer ta recherche');
  await expect(page.locator('body')).toContainText('Connecte-toi pour lancer ta recherche');

  // Le brouillon doit être présent en sessionStorage pour que /recherche le
  // retrouve ensuite (immédiatement ou après le retour du lien magique).
  const draft = await page.evaluate((key) => window.sessionStorage.getItem(key), DRAFT_KEY);
  expect(draft).not.toBeNull();
  const parsedDraft = JSON.parse(draft!);
  expect(parsedDraft.raw).toBe(ANNONCE);
  expect(parsedDraft.parsed.conso).toBe(296);
});

test('pages légales/info accessibles sans session', async ({ page }) => {
  for (const path of ['/mentions-legales', '/confidentialite', '/contact']) {
    const response = await page.goto(path);
    expect(response?.status(), `${path} ne doit pas rediriger/404`).toBe(200);
    expect(new URL(page.url()).pathname).toBe(path);
  }
});
