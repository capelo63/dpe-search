import { test, expect } from '@playwright/test';

// Connexion par code ACTIVÉE (NEXT_PUBLIC_AUTH_CODE_ENABLED=true, serveur dédié, projet « auth-code-on »).
// Connexion robuste : le lien magique ne marche que dans le navigateur de la demande (cookie PKCE) ;
// le code à 6 chiffres de l'e-mail (verifyOtp) marche partout. Faux backend Supabase via page.route.

const SESSION = {
  access_token: 'a.b.c',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'r',
  user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'visiteur@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
};

test('après « Recevoir mon lien » : champ de code visible ; le code saisi connecte (verifyOtp) et mène à la page demandée', async ({ page }) => {
  let verifyBody: Record<string, string> | null = null;
  await page.route('**/auth/v1/otp**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/auth/v1/verify**', (route) => {
    verifyBody = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SESSION) });
  });
  await page.goto('/recherche'); // préchauffe (dev)
  await page.goto('/login?next=%2Frecherche');
  await page.locator('#email').fill('visiteur@example.com');
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect(page.getByTestId('login-sent')).toContainText('code à 6 chiffres');
  await expect(page.locator('#code')).toBeVisible();

  await page.locator('#code').fill('123456');
  await page.getByRole('button', { name: 'Me connecter avec le code' }).click();
  await page.waitForURL((u) => u.pathname === '/recherche');
  expect(verifyBody).toMatchObject({ email: 'visiteur@example.com', token: '123456', type: 'email' });
  // Session posée côté navigateur (cookie @supabase/ssr) : pas besoin du cookie PKCE de la demande.
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'))).toBe(true);
});

test('code invalide ou expiré : message clair, pas le texte technique', async ({ page }) => {
  await page.route('**/auth/v1/otp**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/auth/v1/verify**', (route) =>
    route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }) })
  );
  await page.goto('/login');
  await page.locator('#email').fill('visiteur@example.com');
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await page.locator('#code').fill('000000');
  await page.getByRole('button', { name: 'Me connecter avec le code' }).click();
  await expect(page.locator('body')).toContainText('Ce code n’est pas valide ou a expiré.');
  await expect(page.locator('body')).not.toContainText(/Token has expired/);
  expect(new URL(page.url()).pathname).toBe('/login');
});

test('/login?error=callback : message lisible et champ de code visible (lien ouvert dans un autre navigateur)', async ({ page }) => {
  await page.goto('/login?error=callback');
  await expect(page.getByTestId('login-callback-error')).toHaveText(
    'Ce lien doit être ouvert dans le même navigateur que ta demande. Saisis plutôt le code reçu par e-mail.'
  );
  await expect(page.locator('#code')).toBeVisible();
  await expect(page.locator('#code-email')).toBeVisible();
  // Redemander un lien reste possible.
  await page.getByRole('button', { name: 'Recevoir un nouveau lien' }).click();
  await expect(page.locator('#email')).toBeVisible();
});

test('/auth/callback sans cookie PKCE (autre navigateur) : renvoie vers /login avec le message et le champ de code', async ({ page }) => {
  await page.goto('/auth/callback?code=un-code-pkce&next=%2Frecherche');
  await page.waitForURL(/\/login\?error=callback/);
  await expect(page.getByTestId('login-callback-error')).toBeVisible();
  await expect(page.locator('#code')).toBeVisible();
});

test('/login?error=autre : aucun message affiché (seule la clé « callback » est reconnue)', async ({ page }) => {
  await page.goto('/login?error=Ceci%20est%20un%20faux%20message');
  await expect(page.locator('body')).not.toContainText('faux message');
  await expect(page.getByTestId('login-callback-error')).toHaveCount(0);
  await expect(page.locator('#code')).toHaveCount(0);
});
