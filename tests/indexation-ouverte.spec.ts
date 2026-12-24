import { test, expect } from '@playwright/test';
import { PAGES_PUBLIQUES, verifierPagePublique } from './helpers/seo';

// Serveur avec NEXT_PUBLIC_INDEXING_ENABLED=true (cf. playwright.config.ts, port 3922).
// Même quand l'indexation est ouverte, le parcours, les résultats, la connexion et /auth ne sont
// JAMAIS indexés.

test('indexation ouverte : pages publiques indexables, robots.txt et sitemap.xml', async ({ page, request }) => {
  for (const path of ['/', '/comment-ca-marche']) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute('content', /^index, follow/);
  }

  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/Allow: \//);
  for (const p of ['/recherche', '/shortlist', '/historique', '/login', '/auth']) {
    expect(robots, p).toContain(`Disallow: ${p}`);
  }
  expect(robots).toContain('Sitemap: https://whereislebien.fr/sitemap.xml');

  const xml = await (await request.get('/sitemap.xml')).text();
  expect(xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(PAGES_PUBLIQUES.length);
  for (const p of ['https://whereislebien.fr', 'https://whereislebien.fr/comment-ca-marche', 'https://whereislebien.fr/mentions-legales', 'https://whereislebien.fr/confidentialite', 'https://whereislebien.fr/cgu', 'https://whereislebien.fr/contact']) {
    expect(xml, p).toContain(`<loc>${p}</loc>`);
  }
  for (const p of ['/recherche', '/shortlist', '/login', '/auth', '/historique']) {
    expect(xml, p).not.toContain(`${p}<`);
  }
});

test('indexation ouverte : parcours, connexion et confirmation restent noindex', async ({ page }) => {
  for (const path of ['/recherche', '/login', '/auth/confirm']) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute('content', /noindex/);
  }
});

test('indexation ouverte : chaque page publique est indexable, avec ses métadonnées', async ({ page }) => {
  for (const p of PAGES_PUBLIQUES) {
    await verifierPagePublique(page, p);
    await expect(page.locator('meta[name="robots"]'), p.path).toHaveAttribute('content', /^index, follow/);
  }
});

test('indexation ouverte : historique et résultats d’un compte connecté restent noindex', async ({ page, context }) => {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'seo-prive', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await context.addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3922' }]);
  for (const path of ['/historique', '/shortlist/inconnu']) {
    const r = await page.goto(path);
    expect(new URL(page.url()).pathname, path).toBe(path);
    expect(r!.headers()['x-robots-tag'], path).toBe('noindex, nofollow');
    await expect(page.locator('meta[name="robots"]').first(), path).toHaveAttribute('content', /noindex/);
    await expect(page.locator('meta[name="robots"][content^="index"]'), path).toHaveCount(0);
  }
});
