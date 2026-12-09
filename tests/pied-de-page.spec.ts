import { test, expect } from '@playwright/test';

// Pied de page et pages légales provisoires. Serveur sans NEXT_PUBLIC_CONTACT_EMAIL : « Contact » mène
// à la page /contact (le cas mailto est dans tests/pied-de-page-mailto.spec.ts).

const LEGAL = [
  ['/mentions-legales', 'Mentions légales'],
  ['/confidentialite', 'Politique de confidentialité'],
  ['/conditions-utilisation', "Conditions d'utilisation"],
  ['/contact', 'Contact'],
] as const;

test('pied de page : 4 liens, présents sur l’accueil et sur les autres pages du site', async ({ page }) => {
  for (const path of ['/', '/login', '/comment-ca-marche']) {
    await page.goto(path);
    const nav = page.getByRole('navigation', { name: 'Informations légales' });
    await expect(nav.getByRole('link')).toHaveText(['Mentions légales', 'Politique de confidentialité', "Conditions d'utilisation", 'Contact']);
    await expect(nav.getByRole('link', { name: 'Mentions légales' })).toHaveAttribute('href', '/mentions-legales');
    await expect(nav.getByRole('link', { name: 'Politique de confidentialité' })).toHaveAttribute('href', '/confidentialite');
    await expect(nav.getByRole('link', { name: "Conditions d'utilisation" })).toHaveAttribute('href', '/conditions-utilisation');
    await expect(nav.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
  }
});

for (const [path, title] of LEGAL) {
  test(`${path} : page provisoire « en cours de rédaction », noindex tant que l’indexation est fermée`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByTestId('legal-placeholder')).toHaveText('Page en cours de rédaction.');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page).toHaveTitle(`${title} — Where is le bien ?`);
    await page.getByRole('link', { name: /Retour à l'accueil/ }).click();
    await page.waitForURL((u) => u.pathname === '/');
  });
}
