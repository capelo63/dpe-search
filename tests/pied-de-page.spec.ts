import { test, expect } from '@playwright/test';

// Pied de page et pages légales (le détail des textes est dans tests/pages-legales.spec.ts). Serveur sans NEXT_PUBLIC_CONTACT_EMAIL : « Contact » mène
// à la page /contact (le cas mailto est dans tests/pied-de-page-mailto.spec.ts).

const LEGAL = [
  ['/mentions-legales', 'Mentions légales'],
  ['/confidentialite', 'Politique de confidentialité'],
  ['/cgu', "Conditions générales d'utilisation"],
  ['/contact', 'Contact'],
] as const;

test('pied de page : 5 liens, présents sur l’accueil et sur les autres pages du site', async ({ page }) => {
  for (const path of ['/', '/login', '/comment-ca-marche']) {
    await page.goto(path);
    const nav = page.getByRole('navigation', { name: 'Liens du pied de page' });
    await expect(nav.getByRole('link')).toHaveText(['Comment ça marche', 'Mentions légales', 'Politique de confidentialité', 'CGU', 'Contact']);
    await expect(nav.getByRole('link', { name: 'Comment ça marche' })).toHaveAttribute('href', '/comment-ca-marche');
    await expect(nav.getByRole('link', { name: 'Mentions légales' })).toHaveAttribute('href', '/mentions-legales');
    await expect(nav.getByRole('link', { name: 'Politique de confidentialité' })).toHaveAttribute('href', '/confidentialite');
    await expect(nav.getByRole('link', { name: 'CGU' })).toHaveAttribute('href', '/cgu');
    await expect(nav.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
  }
});

for (const [path, title] of LEGAL) {
  test(`${path} : titre, noindex tant que l’indexation est fermée`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByTestId(path === '/contact' ? 'contact-page' : 'legal-page')).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page).toHaveTitle(`${title} — Where is le bien ?`);
    await page.getByRole('link', { name: /Retour à l'accueil/ }).click();
    await page.waitForURL((u) => u.pathname === '/');
  });
}
