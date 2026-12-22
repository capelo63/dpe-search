import { test, expect, type Page } from '@playwright/test';
import { COPY } from '../lib/copy';

// Écrans de résultats en outre-mer (faux backend, valeurs et adresses inventées).

// ---------- Écrans (faux backend) ----------
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-om', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

test.describe('résultats', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
  });

  test('zone d’outre-mer : encart sous le titre, pas de bouton d’affinage ni « Voir le bâtiment », phrase à la place de la carte', async ({ page }) => {
    await page.goto('/shortlist/q-om-resultats');
    await expect(page.getByTestId('result-card')).toHaveCount(1);
    await expect(page.getByTestId('outre-mer-encart')).toHaveText(COPY.outreMer.encart);
    await expect(page.getByTestId('refine-indisponible')).toHaveText(COPY.outreMer.affinageIndisponible);
    await expect(page.getByTestId('refine-button')).toHaveCount(0);
    await expect(page.getByTestId('view-building')).toHaveCount(0);
    await expect(page.getByTestId('map-unavailable')).toHaveText(COPY.results.mapUnavailable);
    await expect(page.locator('[data-testid=map]')).toHaveCount(0);
  });

  test('zone d’outre-mer sans résultat : « aucun résultat » complété par la phrase outre-mer', async ({ page }) => {
    await page.goto('/shortlist/q-om-vide');
    await expect(page.getByText(COPY.empty.title)).toBeVisible();
    await expect(page.getByTestId('outre-mer-aucun-resultat')).toHaveText(COPY.outreMer.aucunResultat);
  });

  test('France hexagonale : ni encart, ni phrase d’affinage indisponible', async ({ page }) => {
    await page.goto('/shortlist/q-carte-mixte');
    await expect(page.getByTestId('result-card').first()).toBeVisible();
    await expect(page.getByTestId('outre-mer-encart')).toHaveCount(0);
    await expect(page.getByTestId('refine-indisponible')).toHaveCount(0);
  });
});
