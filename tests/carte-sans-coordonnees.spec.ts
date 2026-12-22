import { test, expect, type Page } from '@playwright/test';
import { validPosition, hasMapPosition } from '../lib/geo-france';
import { initialMapCenter } from '../lib/map-center';
import { normalizeAdemeLine } from '../lib/ademe';
import { candidateFromRow, type CandidateRow } from '../lib/db';

// Carte dézoomée sur l'Europe et l'Afrique (recherche à Clermont-Ferrand, 63000) : des DPE dont l'adresse n'a pas été géocodée
// portent `coordonnee_cartographique_x/y_ban = 0` ET un `_geopoint` « -5.98…,-1.36… » (reprojection de Lambert (0, 0), golfe
// de Guinée). Ce n'est ni absent, ni NaN, ni 0 : le filtre « non nul » les laissait passer jusqu'à `fitBounds`.
// Fixtures synthétiques (valeurs inventées, sauf le point du golfe de Guinée, qui est un artefact de projection).

const GUINEE = { lat: -5.98385630920877, lon: -1.363081210117898 };

test.describe('position exploitable : finie, non nulle, dans l’emprise de la France', () => {
  test('refusées : absente, nulle, 0, NaN, chaîne, golfe de Guinée, hors de France', () => {
    for (const [lat, lon] of [
      [null, null], [undefined, undefined], [45.78, null], [null, 3.08], [0, 0], [0, 3.08], [45.78, 0], [NaN, 3.08], [45.78, Infinity],
      ['45.78', '3.08'], [GUINEE.lat, GUINEE.lon], [51.5, -0.12] /* Londres */, [40.4, -3.7] /* Madrid */, [-33.9, 151.2], [48.85, 12.0],
    ] as const) expect(validPosition(lat, lon), `${lat},${lon}`).toBeNull();
  });
  test('acceptées : France hexagonale, Corse, DOM et collectivités d’outre-mer', () => {
    for (const [lat, lon] of [
      [45.78, 3.08] /* Clermont */, [48.85, 2.35] /* Paris */, [43.3, 5.39], [42.15, 9.1] /* Corse */, [51.03, 2.38] /* Dunkerque */,
      [16.24, -61.53] /* Guadeloupe */, [14.6, -61.07] /* Martinique */, [4.92, -52.31] /* Guyane */, [-21.11, 55.53] /* Réunion */,
      [-12.78, 45.23] /* Mayotte */, [46.78, -56.17] /* Saint-Pierre */,
    ] as const) expect(validPosition(lat, lon), `${lat},${lon}`).toEqual({ latitude: lat, longitude: lon });
  });
  test('hasMapPosition', () => {
    expect(hasMapPosition({ latitude: 45.78, longitude: 3.08 })).toBe(true);
    expect(hasMapPosition({ latitude: 0, longitude: 0 })).toBe(false);
    expect(hasMapPosition({ latitude: null, longitude: null })).toBe(false);
  });
});

test.describe('ADEME : adresse non géocodée → aucune position', () => {
  const base = { numero_dpe: 'X', code_insee_ban: '63113', etiquette_dpe: 'C', etiquette_ges: 'C', conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 20 };
  test('x = y = 0 : le _geopoint du golfe de Guinée est écarté', () => {
    const m = normalizeAdemeLine({ ...base, _geopoint: `${GUINEE.lat},${GUINEE.lon}`, coordonnee_cartographique_x_ban: 0, coordonnee_cartographique_y_ban: 0 });
    expect([m.latitude, m.longitude]).toEqual([null, null]);
  });
  test('même sans x/y, un _geopoint hors de France est écarté ; « 0,0 » aussi ; absent aussi', () => {
    for (const g of [`${GUINEE.lat},${GUINEE.lon}`, '0,0', '', undefined, 'abc,def']) {
      const m = normalizeAdemeLine({ ...base, _geopoint: g });
      expect([m.latitude, m.longitude], String(g)).toEqual([null, null]);
    }
  });
  test('adresse géocodée : position conservée', () => {
    const m = normalizeAdemeLine({ ...base, _geopoint: '45.78,3.08', coordonnee_cartographique_x_ban: 708000.5, coordonnee_cartographique_y_ban: 6520000.2 });
    expect([m.latitude, m.longitude]).toEqual([45.78, 3.08]);
  });
});

test.describe('lecture d’un candidat déjà enregistré', () => {
  test('une position du golfe de Guinée enregistrée avant le correctif est lue comme absente', () => {
    const row = { id: 'c', query_id: 'q', latitude: GUINEE.lat, longitude: GUINEE.lon, ademe_numero: 'N', identifiant_ban: 'k', adresse: 'A', code_postal: '63000' } as unknown as CandidateRow;
    const c = candidateFromRow(row);
    expect([c.latitude, c.longitude]).toEqual([null, null]);
    expect(candidateFromRow({ ...row, latitude: 45.78, longitude: 3.08 } as CandidateRow)).toMatchObject({ latitude: 45.78, longitude: 3.08 });
  });
});

test.describe('initialMapCenter : jamais d’adresse non localisée', () => {
  const c = (latitude: number | null, longitude: number | null, codePostal = '63000') => ({ latitude, longitude, codePostal });
  const CLERMONT: [number, number] = [3.107, 45.787];
  test('candidats mixtes : le barycentre ne compte que les adresses localisées', () => {
    const r = initialMapCenter([c(45.78, 3.08), c(45.79, 3.1), c(GUINEE.lat, GUINEE.lon), c(0, 0), c(null, null), c(51.5, -0.12)], '63000');
    expect(r.center[0]).toBeCloseTo(3.09, 5);
    expect(r.center[1]).toBeCloseTo(45.785, 5);
    expect(r.zoom).toBe(12);
  });
  test('aucun localisable : centre de la commune (serveur), sinon France entière', () => {
    const none = [c(GUINEE.lat, GUINEE.lon), c(0, 0), c(null, null)];
    expect(initialMapCenter(none, '63000', CLERMONT)).toEqual({ center: CLERMONT, zoom: 12 });
    expect(initialMapCenter(none, '63000', null)).toEqual({ center: [2.35, 46.6], zoom: 5 });
    expect(initialMapCenter(none, '63000')).toEqual({ center: [2.35, 46.6], zoom: 5 });
    expect(initialMapCenter([], '63000', CLERMONT).zoom).toBe(12);
  });
  test('un centre de commune lui-même hors de France est refusé', () => {
    expect(initialMapCenter([], '63000', [GUINEE.lon, GUINEE.lat])).toEqual({ center: [2.35, 46.6], zoom: 5 });
  });
  test('coordonnées à 0 seulement : France entière', () => {
    expect(initialMapCenter([c(0, 0)], '63000')).toEqual({ center: [2.35, 46.6], zoom: 5 });
  });
});

// ---------- Écran de résultats (faux backend) ----------
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-carte', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
test.beforeEach(async ({ page }) => {
  await signIn(page);
});
const camera = async (page: Page) => {
  const map = page.locator('[data-testid=map]');
  await expect(map).toHaveAttribute('data-center', /^-?[\d.]+,-?[\d.]+$/); // la carte est créée après l'hydratation
  const [lng, lat] = ((await map.getAttribute('data-center')) ?? '').split(',').map(Number);
  return { lng, lat, zoom: Number(await map.getAttribute('data-zoom')) };
};

test('candidats mixtes : 3 repères, 7 cartes, les 4 sans position le disent et ne localisent pas ; carte sur Clermont-Ferrand', async ({ page }) => {
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
  await page.goto('/shortlist/q-carte-mixte');
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(7);
  await expect(page.locator('.dpe-pin')).toHaveCount(3, { timeout: 5000 });
  await expect(page.locator('[data-testid="no-position"]')).toHaveCount(4);
  await expect(page.locator('[data-testid="no-position"]').first()).toHaveText('Position non disponible sur la carte');
  await expect(page.locator('[data-testid="locate-disabled"]')).toHaveCount(4);
  for (const b of await page.locator('[data-testid="locate-disabled"]').all()) await expect(b).toBeDisabled();
  // Cartes localisées : bouton actif, pas de mention.
  const located = page.locator('[data-testid="result-card"]').filter({ hasText: 'Rue Des Tests' });
  await expect(located.first().getByRole('button', { name: 'Voir sur la carte' })).toBeEnabled();
  await expect(located.first().locator('[data-testid="no-position"]')).toHaveCount(0);
  // Caméra : France, zoom de rue ou de quartier (pas l'Europe ni l'Afrique).
  const cam = await camera(page);
  expect(cam.lat).toBeGreaterThan(45.7);
  expect(cam.lat).toBeLessThan(45.85);
  expect(cam.lng).toBeGreaterThan(3.0);
  expect(cam.lng).toBeLessThan(3.2);
  expect(cam.zoom).toBeGreaterThan(10);
});

test('aucun candidat localisable : une phrase à la place de la carte vide, zéro repère', async ({ page }) => {
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
  await page.goto('/shortlist/q-carte-aucune');
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(2);
  await expect(page.locator('.dpe-pin')).toHaveCount(0);
  await expect(page.locator('[data-testid="no-position"]')).toHaveCount(2);
  await expect(page.getByTestId('map-unavailable')).toHaveText("La carte ne peut pas placer ces adresses pour l'instant.");
  await expect(page.locator('[data-testid=map]')).toHaveCount(0);
});

test('aucun candidat localisable et commune introuvable : la même phrase (jamais le golfe de Guinée)', async ({ page }) => {
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
  await page.goto('/shortlist/q-carte-france');
  await expect(page.locator('[data-testid="no-position"]')).toHaveCount(1);
  await expect(page.getByTestId('map-unavailable')).toBeVisible();
  await expect(page.locator('[data-testid=map]')).toHaveCount(0);
});
