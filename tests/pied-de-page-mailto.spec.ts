import { test, expect } from '@playwright/test';

// Serveur avec NEXT_PUBLIC_CONTACT_EMAIL défini (cf. playwright.config.ts, port 3922) et indexation ouverte.

test('contact : mailto configuré par variable d’environnement, pages légales indexables', async ({ page, request }) => {
  await page.goto('/');
  const contact = page.getByRole('navigation', { name: 'Informations légales' }).getByRole('link', { name: 'Contact' });
  await expect(contact).toHaveAttribute('href', 'mailto:contact@example.test');

  await page.goto('/contact');
  await expect(page.getByRole('link', { name: 'contact@example.test' })).toHaveAttribute('href', 'mailto:contact@example.test');

  // Indexation ouverte : les pages légales sont indexables et dans le sitemap ; /contact reste hors sitemap.
  for (const path of ['/mentions-legales', '/confidentialite', '/conditions-utilisation']) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute('content', /^index, follow/);
  }
  const xml = await (await request.get('/sitemap.xml')).text();
  for (const p of ['/mentions-legales', '/confidentialite', '/conditions-utilisation']) {
    expect(xml).toContain(`<loc>https://whereislebien.fr${p}</loc>`);
  }
});
