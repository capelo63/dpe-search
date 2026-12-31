import { test, expect } from '@playwright/test';
import { PAGES_PUBLIQUES, verifierPagePublique } from './helpers/seo';
import { robotsRules, sitemapEntries, NEVER_INDEXED_PATHS, SITEMAP_PAGES } from '../lib/seo';
import { isPublicPath } from '../lib/public-paths';
import { buildCsp } from '../lib/csp';

// Indexation FERMÉE sur ce serveur (valeur par défaut) ; le cas « ouverte » est dans indexation-ouverte.spec.ts.

test('métadonnées, canonique et structure de chaque page publique ; noindex tant que le drapeau est coupé', async ({ page }) => {
  const descriptions = new Set<string>();
  for (const p of PAGES_PUBLIQUES) {
    descriptions.add(await verifierPagePublique(page, p));
    await expect(page.locator('meta[name="robots"]'), p.path).toHaveAttribute('content', 'noindex, nofollow');
  }
  expect(descriptions.size).toBe(PAGES_PUBLIQUES.length);
});

test('données structurées : un bloc JSON valide sur l’accueil, sans prix ni donnée d’éditeur, aucune FAQ', async ({ page }) => {
  await page.goto('/');
  const blocs = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(blocs).toHaveLength(1);
  const data = JSON.parse(blocs[0]);
  expect(Object.keys(data).sort()).toEqual(['@context', '@type', 'applicationCategory', 'description', 'inLanguage', 'name', 'operatingSystem', 'url']);
  expect(data).toMatchObject({ '@type': 'WebApplication', url: 'https://whereislebien.fr', inLanguage: 'fr', operatingSystem: 'Web' });
  expect(blocs[0]).not.toMatch(/offers|siren|address|@whereislebien|FAQPage/i);
});

test('image de partage générée : PNG 1200x630, lisible sans session', async ({ request }) => {
  const r = await request.get('/opengraph-image', { maxRedirects: 0 });
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toBe('image/png');
  const b = await r.body();
  expect({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) }).toEqual({ w: 1200, h: 630 });
});

test('routes d’authentification, API et zones privées : en-tête X-Robots-Tag, absent des pages publiques', async ({ request }) => {
  for (const p of ['/login', '/recherche', '/historique', '/biens', '/shortlist/x', '/auth/confirm', '/auth/callback', '/logout', '/api/quota']) {
    const r = await request.get(p, { maxRedirects: 0 });
    expect(r.headers()['x-robots-tag'], p).toBe('noindex, nofollow');
  }
  for (const p of PAGES_PUBLIQUES) expect((await request.get(p.path)).headers()['x-robots-tag'], p.path).toBeUndefined();
});

test('robots et plan du site : drapeau coupé puis actif', () => {
  expect(robotsRules(false)).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  expect(sitemapEntries(false)).toEqual([]);
  expect(robotsRules(true)).toEqual({ rules: { userAgent: '*', allow: '/', disallow: NEVER_INDEXED_PATHS }, sitemap: 'https://whereislebien.fr/sitemap.xml' });
  expect(sitemapEntries(true)).toEqual(sitemapEntries(true));
  expect(SITEMAP_PAGES.map((p) => p.path)).toEqual(PAGES_PUBLIQUES.map((p) => p.path));
  for (const { path, modifie } of SITEMAP_PAGES) {
    expect(isPublicPath(path), path).toBe(true);
    expect(NEVER_INDEXED_PATHS.some((n) => path.startsWith(n)), path).toBe(false);
    expect(modifie, path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(modifie).getTime(), path).toBeLessThanOrEqual(Date.now());
  }
});

test('la CSP n’est pas affaiblie : script-src garde nonce et strict-dynamic, sans unsafe-inline', () => {
  const script = buildCsp('abc').split(';').find((d) => d.trim().startsWith('script-src'))!;
  expect(script).toContain("'nonce-abc'");
  expect(script).toContain("'strict-dynamic'");
  expect(script).not.toContain("'unsafe-inline'");
});
