import { test, expect } from '@playwright/test';

// Non-régression : "/" doit être consultable par un visiteur déconnecté
// (plus de redirection vers /login), mais l'envoi de la recherche depuis le
// parcours de recherche doit toujours exiger une session — avec le
// brouillon conservé pour être repris après connexion (cf.
// lib/supabase-middleware.ts, components/HomeHero.tsx).



test('visiteur déconnecté sur / : pas de redirection, la page s\'affiche', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/');
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toContainText('Where is le bien ?');
  // Fragment anglais dans une page française : balisé lang="en".
  await expect(h1.locator('span[lang="en"]')).toHaveCount(1);
  await expect(page.locator('body')).toContainText('Le bien is in the quartier !');
  await expect(page).toHaveTitle('Where is le bien ? — retrouve les adresses probables d\u2019une annonce');
  // En-tête : "Comment ça marche" + "Connexion", jamais "Mes recherches".
  await expect(page.locator('header a[href="/login"]').filter({ visible: true })).toBeVisible();
  await expect(page.locator('header a[href="/historique"]')).toHaveCount(0);
});

test('visiteur déconnecté : « Je saisis les valeurs moi-même » ouvre le parcours sans connexion', async ({ page }) => {
  await page.goto('/recherche');
  await page.goto('/');
  await page.getByRole('link', { name: 'Je saisis les valeurs moi-même' }).click();
  await page.waitForURL(/\/recherche/);
  expect(new URL(page.url()).pathname).toBe('/recherche');
  await expect(page.getByRole('heading', { name: /maison/ })).toBeVisible(); // première question : maison ou appartement
  await page.getByTestId('type-peu-importe').click();
  await expect(page.getByRole('heading', { name: /consommation/ })).toBeVisible();
});

test('visiteur déconnecté : /recherche?queryId= (recherche enregistrée) exige toujours une session', async ({ page }) => {
  await page.goto('/recherche?queryId=abc');
  await page.waitForURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/recherche?queryId=abc');
});

test('pages légales/info accessibles sans session', async ({ page }) => {
  for (const path of ['/mentions-legales', '/confidentialite', '/contact']) {
    const response = await page.goto(path);
    expect(response?.status(), `${path} ne doit pas rediriger/404`).toBe(200);
    expect(new URL(page.url()).pathname).toBe(path);
  }
});

// Sécurité : /login?next=… ne doit jamais pouvoir rediriger hors du site
// (cf. lib/safe-redirect.ts). On intercepte l'appel réel à l'API Supabase
// (POST .../auth/v1/otp?redirect_to=…) pour vérifier ce que l'app lui
// envoie réellement, sans dépendre d'un backend Supabase fonctionnel.
for (const maliciousNext of ['//evil.com', 'https://evil.com']) {
  test(`/login?next=${maliciousNext} : retombe sur /recherche, jamais de redirection externe`, async ({
    page,
  }) => {
    let capturedRedirectTo: string | null = null;
    await page.route('**/auth/v1/otp**', async (route) => {
      capturedRedirectTo = new URL(route.request().url()).searchParams.get('redirect_to');
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/login?next=${encodeURIComponent(maliciousNext)}`);
    await page.locator('#email').fill('visiteur@example.com');
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('body')).toContainText('On t’a envoyé un e-mail');

    expect(capturedRedirectTo).not.toBeNull();
    const redirectUrl = new URL(capturedRedirectTo!);
    expect(redirectUrl.pathname).toBe('/auth/confirm');
    expect(redirectUrl.searchParams.get('next')).toBe('/recherche');
  });
}

test('/login?message=clé-inconnue : n\'affiche aucun texte arbitraire', async ({ page }) => {
  await page.goto('/login?message=ceci-nexiste-pas-dans-lib-login-messages');
  await expect(page.locator('body')).not.toContainText('ceci-nexiste-pas-dans-lib-login-messages');
  // La bulle de message ne doit tout simplement pas exister quand la clé est
  // inconnue (pas de texte vide ou de bulle "fantôme" non plus).
  await expect(page.locator('[data-testid="login-message"]')).toHaveCount(0);
});

// Limite d'envoi (429, code over_email_send_rate_limit) : jamais le texte
// technique brut de Supabase, toujours le message de lib/copy.ts.
test('/login : limite d\'envoi 429 -> message de patience, pas « email rate limit exceeded »', async ({ page }) => {
  await page.route('**/auth/v1/otp**', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 429,
        error_code: 'over_email_send_rate_limit',
        msg: 'email rate limit exceeded',
      }),
    })
  );
  await page.goto('/login');
  await page.locator('#email').fill('visiteur@example.com');
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('body')).toContainText('Patiente une minute avant de redemander un lien.');
  await expect(page.locator('body')).not.toContainText(/rate limit/i);
});

test('/login : erreur réseau à l\'envoi -> message générique, pas « NetworkError »', async ({ page }) => {
  await page.route('**/auth/v1/otp**', (route) => route.abort('failed'));
  await page.goto('/login');
  await page.locator('#email').fill('visiteur@example.com');
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('body')).toContainText(
    'Impossible d\u2019envoyer le lien pour le moment. Réessaie dans un instant.'
  );
  await expect(page.locator('body')).not.toContainText(/NetworkError|Failed to fetch/i);
});

// Nom et logo (lib/brand.ts) : « where is le bien ? » en en-tête, « Where is le bien ? »
// en pied de page, aucune trace de l'ancien nom dans l'interface.
test('/ : logo et nom « Where is le bien ? », plus d\'ancien nom', async ({ page }) => {
  await page.goto('/');
  const logo = page.locator('header [lang="en"]').first();
  await expect(logo).toHaveText(/where is le bien\s\?/);
  await expect(logo.locator('span.text-primary')).toHaveText('le bien');
  await expect(page.locator('footer')).toContainText(/Where is le bien\s\?/);
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute('content', /Where is le bien/);
  await expect(page.locator('body')).not.toContainText(/ouestcebien|whereisbien|where is bien/i);
  const html = await page.content();
  expect(html).not.toMatch(/ouestcebien|whereisbien|where is bien/i);
  // Pied de page : adresses probables, jamais « l'adresse » au singulier.
  await expect(page.locator('footer')).toContainText(
    "Retrouve les adresses probables d'une annonce immobilière à partir de son diagnostic énergétique."
  );
});

test('« Ni publicité ni revente » : sous la zone de dépôt et sur « Comment ça marche », sans aucune ressource d’un autre site', async ({ page }) => {
  const externes: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && !['localhost', '127.0.0.1'].includes(u.hostname)) externes.push(u.hostname);
  });
  const phrase = 'Ni publicité ni revente de tes recherches.';
  await page.goto('/');
  await expect(page.getByTestId('home-sans-publicite')).toHaveText(phrase);
  const [zone, mention] = [(await page.getByTestId('capture-dropzone').boundingBox())!, (await page.getByTestId('home-sans-publicite').boundingBox())!];
  expect(mention.y).toBeGreaterThan(zone.y + zone.height);
  expect(mention.y - (zone.y + zone.height)).toBeLessThan(200);
  await page.goto('/comment-ca-marche');
  await expect(page.getByTestId('comment-sans-publicite')).toHaveText(phrase);
  await page.waitForLoadState('networkidle');
  expect(externes).toEqual([]);
});
