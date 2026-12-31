import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Carte des résultats (MapLibre) : repères, bulle, commandes, à 360 px et sur ordinateur. Aucun accès réseau : tuiles remplacées
// par une image unie. Résultats synthétiques du faux backend.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function ouvrir(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-carte', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
  const erreurs: string[] = [];
  page.on('pageerror', (e) => erreurs.push(String(e)));
  await page.addInitScript(() => addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`)));
  page.on('console', (m) => m.text().startsWith('CSP ') && erreurs.push(m.text()));
  await page.route('https://data.geopf.fr/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG }));
  const res = await page.request.post('/api/queries', { data: { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 } });
  const { queryId } = (await res.json()) as { queryId: string };
  await page.goto(`/shortlist/${queryId}`);
  return erreurs;
}

test('version minimale de MapLibre', () => {
  const [majeure, mineure, correctif] = (JSON.parse(readFileSync('node_modules/maplibre-gl/package.json', 'utf8')) as { version: string }).version.split('.').map(Number);
  const v = majeure * 1e6 + mineure * 1e3 + correctif;
  expect(v >= 5_024_001 && (majeure !== 6 || v >= 6_004_001)).toBe(true);
});

for (const [nom, taille] of [['360 px', { width: 360, height: 780 }], ['ordinateur', { width: 1280, height: 900 }]] as const) {
  test(`carte à ${nom} : repères nommés, bulle, zoom, mention IGN, sans erreur ni blocage CSP`, async ({ page }) => {
    await page.setViewportSize(taille);
    const erreurs = await ouvrir(page);
    if (taille.width < 1000) await page.getByRole('button', { name: 'Voir la carte' }).click();
    const carte = page.getByTestId('map');
    await expect(carte.locator('.maplibregl-canvas')).toBeVisible();
    await expect(carte.getByRole('button', { name: 'Repère 1 : 21 Avenue du Prado' })).toBeVisible();
    await expect(carte.getByRole('button', { name: 'Repère 2 : 8 Rue Paradis' })).toBeVisible();
    for (const repere of await carte.locator('.maplibregl-marker').all()) {
      const b = (await repere.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(43.5);
    }
    await expect(carte.locator('.maplibregl-ctrl-attrib-inner')).toContainText('IGN');
    await expect(carte.getByRole('link', { name: 'IGN' })).toHaveAttribute('rel', 'noopener noreferrer');

    if (taille.width < 1000) await page.getByRole('button', { name: 'Voir la liste' }).click();
    await page.getByRole('button', { name: 'Voir sur la carte' }).first().click();
    const bulle = carte.locator('.maplibregl-popup');
    await expect(bulle).toContainText('1. 21 Avenue du Prado');
    await expect(bulle.getByRole('link', { name: 'Street View' })).toBeVisible();
    await expect(carte).toHaveAttribute('data-zoom', '15.00');
    await bulle.locator('.maplibregl-popup-close-button').click();
    await expect(bulle).toHaveCount(0);

    await carte.locator('.maplibregl-ctrl-zoom-in').click();
    await expect(carte).toHaveAttribute('data-zoom', '16.00');
    // Clavier : un repère est un bouton, « Entrée » ouvre sa bulle.
    await carte.getByRole('button', { name: /^Repère 1 :/ }).press('Enter');
    await expect(bulle).toContainText('1. 21 Avenue du Prado');

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(taille.width);
    expect(erreurs).toEqual([]);
  });
}

test('à 360 px : « Copier l\'adresse » copie l\'adresse complète, confirme, et le lien Pappers vise la position', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 360, height: 780 });
  const erreurs = await ouvrir(page);
  await page.getByRole('button', { name: 'Voir sur la carte' }).first().click();
  const carte = page.getByTestId('map');
  const bulle = carte.locator('.maplibregl-popup');
  await expect(carte).toHaveAttribute('data-zoom', '15.00');
  await expect(bulle.getByRole('link', { name: 'Pappers' })).toHaveAttribute('href', /^https:\/\/immobilier\.pappers\.fr\/\?lat=[\d.]+&lon=[\d.]+&z=19&parcelles=true$/);

  const bouton = bulle.getByRole('button', { name: "Copier l'adresse" });
  for (const cible of [bouton, bulle.getByRole('link', { name: 'Pappers' })]) expect((await cible.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await expect(bulle.getByRole('status')).toHaveText('');
  await bouton.click();
  await expect(bulle.getByRole('status')).toHaveText('Adresse copiée');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('21 Avenue du Prado, 13006 Marseille');

  // La bulle entière, confirmation comprise, tient dans la carte.
  const [b, c] = [(await bulle.boundingBox())!, (await carte.boundingBox())!];
  expect(b.x).toBeGreaterThanOrEqual(c.x);
  expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width + 0.5);
  expect(b.y).toBeGreaterThanOrEqual(c.y);
  expect(b.y + b.height).toBeLessThanOrEqual(c.y + c.height + 0.5);
  await expect(carte).toHaveAttribute('data-center', '5.3900,43.2800'); // venue de la liste : le repère est bien centré
  if (process.env.CARTE_SHOT) await carte.screenshot({ path: process.env.CARTE_SHOT });

  // Presse-papiers refusé : le message le dit et donne l'adresse à recopier.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refus')); });
  await bouton.click();
  await expect(bulle.getByRole('status')).toHaveText('Copie impossible. Adresse : 21 Avenue du Prado, 13006 Marseille');
  expect(erreurs).toEqual([]);
});
