import { expect, type Page } from '@playwright/test';

// Attendus des pages publiques, partagés entre l'indexation fermée (seo.spec.ts) et ouverte.
const S = ' — Where is le bien ?';
export const PAGES_PUBLIQUES = [
  { path: '/', titre: 'Where is le bien ? — retrouve les adresses probables d’une annonce' },
  { path: '/comment-ca-marche', titre: `Comment ça marche${S}` },
  { path: '/mentions-legales', titre: `Mentions légales${S}` },
  { path: '/confidentialite', titre: `Politique de confidentialité${S}` },
  { path: '/cgu', titre: `Conditions générales d'utilisation${S}` },
  { path: '/contact', titre: `Contact${S}` },
];

const plat = (s: string | null) => (s ?? '').replace(/\u00a0/g, ' ');

/** Titre, description, canonique, Open Graph, Twitter, langue, h1 et main ; renvoie la description. */
export async function verifierPagePublique(page: Page, { path, titre }: (typeof PAGES_PUBLIQUES)[number]) {
  await page.goto(path);
  const contenu = async (sel: string, attr = 'content') => plat(await page.locator(sel).getAttribute(attr));
  const url = `https://whereislebien.fr${path === '/' ? '' : path}`;
  expect(plat(await page.title()), path).toBe(titre);
  const description = await contenu('meta[name="description"]');
  expect(description.length, `${path} : ${description}`).toBeGreaterThanOrEqual(120);
  expect(description.length, `${path} : ${description}`).toBeLessThanOrEqual(160);
  expect(await contenu('link[rel="canonical"]', 'href'), path).toBe(url);
  for (const [sel, attendu] of [
    ['meta[property="og:title"]', titre],
    ['meta[property="og:description"]', description],
    ['meta[property="og:url"]', url],
    ['meta[property="og:locale"]', 'fr_FR'],
    ['meta[property="og:image:width"]', '1200'],
    ['meta[property="og:image:height"]', '630'],
    ['meta[name="twitter:card"]', 'summary_large_image'],
    ['meta[name="twitter:title"]', titre],
    ['meta[name="twitter:description"]', description],
  ]) {
    expect(await contenu(sel), `${path} ${sel}`).toBe(attendu);
  }
  for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    expect(await contenu(sel), `${path} ${sel}`).toMatch(/^https:\/\/whereislebien\.fr\/opengraph-image(\?\w+)?$/);
  }
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('h1'), path).toHaveCount(1);
  await expect(page.locator('main'), path).toHaveCount(1);
  await expect(page.locator('footer'), path).toHaveCount(1);
  return description;
}
