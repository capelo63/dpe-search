import { test, expect, type Page } from '@playwright/test';
import { COPY } from '../lib/copy';
import { pendingBdnbCriteria } from '../lib/enrich-plan';
import { anneeAffichee } from '../lib/annee-affichee';
import { communeDisplayName } from '../lib/communes-text';
import { postalCodeLabel } from '../lib/communes';

// Finitions : textes et conditions d'affichage corrigés après essais réels. Fixtures synthétiques (valeurs inventées).

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-fin', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
});

// ---------- 2. Bandeau « applique-… » ----------
test.describe('bandeau « Tu as indiqué … : applique-… pour affiner »', () => {
  test('accord : un critère féminin → « la », masculin → « le », plusieurs → « les »', () => {
    const r = COPY.results;
    expect(r.refineCriteria([r.refineCriterion.annee.text], true)).toBe("Tu as indiqué l'année : applique-la pour affiner.");
    expect(r.refineCriteria([r.refineCriterion.niveaux.text], false)).toBe('Tu as indiqué le nombre de niveaux : applique-le pour affiner.');
    expect(r.refineCriteria([r.refineCriterion.lots.text], false)).toBe('Tu as indiqué le nombre de lots : applique-le pour affiner.');
    expect(r.refineCriteria([r.refineCriterion.annee.text, r.refineCriterion.lots.text], false)).toBe(
      "Tu as indiqué l'année et le nombre de lots : applique-les pour affiner."
    );
  });
  test('critères encore à vérifier (calcul pur)', () => {
    const unverified = (key: string) => ({ criteria: [{ key, status: 'unverified' }] });
    const confirmed = (key: string) => ({ criteria: [{ key, status: 'confirmed' }] });
    expect(pendingBdnbCriteria(['annee'], [unverified('annee')])).toEqual(['annee']);
    expect(pendingBdnbCriteria(['annee'], [confirmed('annee')])).toEqual([]);
    // L'année exacte du DPE tranche : rien à gagner, même « non vérifiée » par ailleurs.
    expect(pendingBdnbCriteria(['annee'], [{ anneeConstructionAdeme: 1986, criteria: [{ key: 'annee', status: 'confirmed' }] }])).toEqual([]);
    expect(pendingBdnbCriteria(['niveaux', 'lots'], [{ criteria: [{ key: 'niveauxTotal', status: 'unverified' }, { key: 'lots', status: 'confirmed' }] }])).toEqual(['niveaux']);
    expect(pendingBdnbCriteria(['annee'], [])).toEqual([]);
  });
  test('année saisie 1986, DPE avec année exacte 1986 : ni bandeau ni bouton', async ({ page }) => {
    await page.goto('/shortlist/q-annee-tranchee');
    await expect(page.locator('[data-testid="result-card"]')).toHaveCount(1);
    await expect(page.getByTestId('refine-bar')).toHaveCount(0);
    await expect(page.getByTestId('refine-criteria')).toHaveCount(0);
    await expect(page.getByTestId('refine-button')).toHaveCount(0);
  });
  test('année saisie mais DPE à période seulement : bandeau « applique-la » et bouton', async ({ page }) => {
    await page.goto('/shortlist/q-annee-periode');
    await expect(page.getByTestId('refine-criteria')).toHaveText("Tu as indiqué l'année : applique-la pour affiner.");
    await expect(page.getByTestId('refine-button')).toBeVisible();
  });
  test('un seul critère masculin saisi : « applique-le »', async ({ page }) => {
    await page.goto('/shortlist/q-niveaux-seul');
    await expect(page.getByTestId('refine-criteria')).toHaveText('Tu as indiqué le nombre de niveaux : applique-le pour affiner.');
  });
});

// ---------- 6. Bulle de la carte : l'année du DPE ----------
test.describe('bulle de la carte', () => {
  test('année affichée : BDNB, sinon année exacte du DPE, sinon période du DPE', () => {
    const base = { bdnbAnneeConstruction: null, anneeConstructionAdeme: null, periodeConstruction: null };
    expect(anneeAffichee({ ...base, bdnbAnneeConstruction: 1990, anneeConstructionAdeme: 1986 })).toEqual({ kind: 'annee', value: '1990' });
    expect(anneeAffichee({ ...base, anneeConstructionAdeme: 1986 })).toEqual({ kind: 'annee', value: '1986' });
    expect(anneeAffichee({ ...base, periodeConstruction: '1975-1988' })).toEqual({ kind: 'periode', value: '1975-1988' });
    expect(anneeAffichee(base)).toBeNull();
  });
  test('la bulle reprend l’année du DPE (pas « Année : – »), ou sa période', async ({ page }) => {
    await page.goto('/shortlist/q-annee-tranchee');
    await page.getByRole('button', { name: 'Voir sur la carte' }).first().click();
    await expect(page.locator('.maplibregl-popup')).toContainText('Année : 1986');
    await expect(page.locator('.maplibregl-popup')).not.toContainText('Année : –');
    await page.goto('/shortlist/q-annee-periode');
    await page.getByRole('button', { name: 'Voir sur la carte' }).first().click();
    await expect(page.locator('.maplibregl-popup')).toContainText('Période : 1975-1988');
  });
});

// ---------- 7. Noms de communes à tirets ----------
test.describe('noms de communes', () => {
  test('tirets rétablis (base La Poste sans tirets), connecteurs en minuscule, article initial séparé', () => {
    const cases: [string, string][] = [
      ['Clermont Ferrand', 'Clermont-Ferrand'], ['Boulogne Sur Mer', 'Boulogne-sur-Mer'], ['Aix En Provence', 'Aix-en-Provence'],
      ['La Roche Sur Yon', 'La Roche-sur-Yon'], ["Les Sables d'Olonne", "Les Sables-d'Olonne"], ['Mont de Marsan', 'Mont-de-Marsan'],
      ["L'Abergement de Varey", "L'Abergement-de-Varey"], ['Saint-Etienne En Bresse', 'Saint-Etienne-en-Bresse'],
    ];
    for (const [raw, shown] of cases) expect(communeDisplayName(raw), raw).toBe(shown);
  });
  test('inchangés : un seul mot, article + un mot, arrondissements', () => {
    for (const n of ['Ambert', 'Le Havre', 'La Rochelle', 'Le Mans', 'Lyon 3e', 'Marseille 4e', 'Paris 15e', 'Saint-Etienne']) expect(communeDisplayName(n), n).toBe(n);
  });
  test('table : 63000 s’affiche « Clermont-Ferrand » ; 63600 reste « Ambert »', () => {
    expect(postalCodeLabel('63000')).toBe('Clermont-Ferrand');
    expect(postalCodeLabel('63600')).toContain('Ambert');
  });
  test('carte de résultat : « 63000 Clermont-Ferrand »', async ({ page }) => {
    await page.goto('/shortlist/q-annee-tranchee');
    await expect(page.locator('[data-testid="result-card"]').first()).toContainText('63000 Clermont-Ferrand');
  });
});

// ---------- 8. Erreur temporaire de la BDNB ≠ adresse sans bâtiment ----------
test('messages distincts : panne temporaire (« réessaie ») et adresse sans bâtiment (définitif)', () => {
  expect(COPY.results.buildingError).toBe('Données du bâtiment indisponibles, réessaie.');
  expect(COPY.results.buildingAbsent).toBe('Pas de données de bâtiment pour cette adresse.');
  expect(COPY.results.buildingAbsent).not.toMatch(/réessaie/);
});
