import { test, expect } from '@playwright/test';

// 404 aux couleurs du site. (Un chemin inconnu hors des préfixes publics redirige vers /login pour un
// visiteur déconnecté, protection par défaut du middleware : on teste donc un sous-chemin public.)

test('404 : page aux couleurs du site, lien vers l’accueil, statut 404', async ({ page }) => {
  const res = await page.goto('/contact/page-qui-n-existe-pas');
  expect(res?.status()).toBe(404);
  const screen = page.getByTestId('status-screen');
  await expect(screen.getByRole('heading', { level: 1 })).toHaveText('Cette page est introuvable');
  await expect(screen).toContainText("Le lien est peut-être incorrect, ou la page n'existe plus.");
  // Couleurs du site : code en accent, titre en encre.
  await expect(screen.getByText('404')).toHaveCSS('color', 'rgb(41, 73, 255)');
  await expect(screen.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(20, 33, 61)');
  await expect(page.locator('header [lang="en"]')).toContainText('le bien');
  await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await screen.getByRole('link', { name: "Retour à l'accueil" }).click();
  await page.waitForURL((u) => u.pathname === '/');
});
