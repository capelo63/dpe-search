import { test, expect } from '@playwright/test';

// Métadonnées, icônes, image de partage, manifest. Indexation FERMÉE (valeur par défaut) sur ce
// serveur ; le cas « ouverte » est dans tests/indexation-ouverte.spec.ts (serveur dédié).

const SUFFIX = ' — Where is le bien ?';

function pngSize(buf: Buffer): { w: number; h: number } {
  expect(buf.subarray(1, 4).toString()).toBe('PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

test('titres et descriptions propres par page, en français', async ({ page }) => {
  const cases: [string, string | RegExp][] = [
    ['/', 'Where is le bien ? — retrouve les adresses probables d’une annonce'],
    ['/comment-ca-marche', `Comment ça marche${SUFFIX}`],
    ['/login', `Connexion${SUFFIX}`],
    ['/recherche', `Ta recherche${SUFFIX}`],
  ];
  const descriptions = new Set<string>();
  for (const [path, title] of cases) {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
    const d = await page.locator('meta[name="description"]').getAttribute('content');
    expect(d && d.length > 30, path).toBeTruthy();
    descriptions.add(d!);
  }
  // Une description distincte par page (accueil, comment ça marche, parcours, connexion).
  expect(descriptions.size).toBe(cases.length);
});

test('aucune donnée de la recherche dans le titre ou la description du parcours', async ({ page }) => {
  await page.goto('/recherche?rc=177&rg=29&rz=13004&re=5');
  const head = (await page.title()) + (await page.locator('meta[name="description"]').getAttribute('content'));
  expect(head).not.toMatch(/177|13004|@/);
});

test('indexation fermée : noindex sur les pages, robots.txt interdit tout, sitemap vide', async ({ page, request }) => {
  for (const path of ['/', '/comment-ca-marche', '/login', '/recherche']) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute('content', /noindex/);
  }
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toMatch(/User-Agent: \*\s+Disallow: \/\s*$/i);
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).not.toContain('<loc>');
});

test('icônes (SVG + PNG 32/180/512), manifest et image de partage 1200x630', async ({ page, request }) => {
  await page.goto('/');
  const hrefs = await page.locator('link[rel~="icon"], link[rel="apple-touch-icon"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  expect(hrefs).toEqual(expect.arrayContaining(['/icon.svg', '/icons/icon-32.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png']));

  for (const [url, size] of [
    ['/icons/icon-32.png', 32],
    ['/icons/apple-touch-icon.png', 180],
    ['/icons/icon-512.png', 512],
  ] as const) {
    const r = await request.get(url);
    expect(r.status(), url).toBe(200);
    expect(pngSize(await r.body()), url).toEqual({ w: size, h: size });
  }
  // favicon.ico (dérivé de icon-32.png) : servi sans session et déclaré, l'icône SVG restant déclarée.
  const ico = await request.get('/favicon.ico', { maxRedirects: 0 });
  expect(ico.status()).toBe(200);
  expect(ico.headers()['content-type']).toBe('image/x-icon');
  const octets = await ico.body();
  expect([octets.readUInt16LE(2), octets.readUInt16LE(4), octets[6], octets[7]]).toEqual([1, 1, 32, 32]);
  expect(hrefs.some((h) => h!.startsWith('/favicon.ico'))).toBe(true);

  const svg = await request.get('/icon.svg');
  expect(svg.status()).toBe(200);
  expect(await svg.text()).toContain('<svg');

  // Open Graph / Twitter : image 1200x630 en URL absolue sur le domaine de la marque.
  const og = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(og).toBe('https://whereislebien.fr/opengraph-image');
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  const img = await request.get('/opengraph-image');
  expect(img.status()).toBe(200);
  expect(pngSize(await img.body())).toEqual({ w: 1200, h: 630 });

  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  const m = await manifest.json();
  expect(m.name.replace(/\u00a0/g, ' ')).toBe('Where is le bien ?');
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['32x32', '180x180', '512x512']);
});
