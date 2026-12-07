import { test, expect } from '@playwright/test';

// Connexion par code DÉSACTIVÉE (valeur par défaut de NEXT_PUBLIC_AUTH_CODE_ENABLED) : comportement « lien seul ».
// Le même scénario avec l'interrupteur activé est dans tests/login-code.spec.ts (projet « auth-code-on »).

test('désactivé : /login?error=callback dit de redemander un lien, sans champ de code', async ({ page }) => {
  await page.goto('/login?error=callback');
  await expect(page.getByTestId('login-callback-error')).toHaveText(
    'Ce lien doit être ouvert dans le même navigateur que ta demande. Redemande un lien depuis ce navigateur.'
  );
  await expect(page.locator('body')).not.toContainText('code');
  await expect(page.locator('#code')).toHaveCount(0);
  await expect(page.getByTestId('login-code-form')).toHaveCount(0);
  // On peut redemander un lien tout de suite.
  await expect(page.locator('#email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeVisible();
});

test('désactivé : après « Recevoir mon lien », message sans code et aucun champ de code', async ({ page }) => {
  await page.route('**/auth/v1/otp**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.goto('/login');
  await page.locator('#email').fill('visiteur@example.com');
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect(page.getByTestId('login-sent')).toContainText('même navigateur que ta demande');
  await expect(page.getByTestId('login-sent')).not.toContainText('code');
  await expect(page.locator('#code')).toHaveCount(0);
});

test('/auth/callback sans cookie PKCE (désactivé) : message « redemande un lien », pas de champ de code', async ({ page }) => {
  await page.goto('/auth/callback?code=un-code-pkce&next=%2Frecherche');
  await page.waitForURL(/\/login\?error=callback/);
  await expect(page.getByTestId('login-callback-error')).toContainText('Redemande un lien depuis ce navigateur.');
  await expect(page.locator('#code')).toHaveCount(0);
});
