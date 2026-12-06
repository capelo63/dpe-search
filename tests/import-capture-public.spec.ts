import { test, expect, type Page } from '@playwright/test';

// Visiteur SANS session (contexte vierge, serveur avec middleware d'auth actif) :
// accueil, lecture de la capture, récap et questions restent publics ; la
// connexion n'est demandée qu'au lancement (« Voir les résultats »), valeurs conservées.

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const DRAFT_KEY = 'ouestcebien:recherche-draft';
const REL = { consoKwh: 'ancre', gesKg: 'ancre', surface: 'absent', etage: 'ancre', anneeConstruction: 'absent', dateDpe: 'absent', prix: 'absent', arrondissement: 'ancre' };
const EXTRACTED = { consoKwh: 172, gesKg: 26, surface: null, etage: 5, anneeConstruction: null, dateDpe: null, prix: null, arrondissement: 4, reliability: REL };

/** Suit toutes les navigations (y compris redirections serveur) pour prouver qu'aucune ne passe par /login. */
function trackPaths(page: Page) {
  const paths: string[] = [];
  page.on('response', (r) => {
    if (r.request().isNavigationRequest()) paths.push(new URL(r.url()).pathname);
  });
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) paths.push(new URL(f.url()).pathname);
  });
  return paths;
}

async function dropWhenReady(page: Page) {
  for (let i = 0; i < 20; i++) {
    try {
      await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
      await page.waitForURL((u) => u.pathname !== '/', { timeout: 1500 });
      return;
    } catch {
      /* page pas encore hydratée */
    }
  }
  throw new Error('aucune navigation après le dépôt');
}

test('sans session : capture → récap visible, aucun passage par /login ; connexion seulement à « Voir les résultats »', async ({ page }) => {
  await page.addInitScript((r) => {
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = { read: async () => r };
  }, EXTRACTED);
  // Préchauffe la compilation (next dev) pour ne pas gêner la navigation.
  await page.goto('/recherche');
  await page.goto('/');
  const paths = trackPaths(page);

  await dropWhenReady(page);
  await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/recherche');
  expect(paths).not.toContain('/login');

  // Récap → questions manquantes / détails : toujours sans compte.
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=surface/); // surface absente de la capture : question facultative
  await page.getByRole('button', { name: 'Je ne sais pas, passer' }).click();
  await page.waitForURL(/step=details/);
  expect(paths).not.toContain('/login');

  // Lancement : c'est ici (et seulement ici) que la connexion est demandée.
  await page.getByRole('button', { name: 'Voir les résultats' }).click();
  await page.waitForURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/recherche');
  const draft = JSON.parse((await page.evaluate((k) => window.sessionStorage.getItem(k), DRAFT_KEY)) ?? 'null');
  expect(draft.parsed).toMatchObject({ conso: 172, ges: 26, etage: 5, arrondissement: '13004' });
  expect(JSON.stringify(draft)).not.toMatch(/data:image|blob:|iVBOR/);
});

test('sans session : « coller le texte » et saisie à la main restent publics jusqu’au lancement', async ({ page }) => {
  await page.goto('/recherche');
  await page.goto('/');
  const paths = trackPaths(page);

  await page.getByRole('button', { name: /Colle le texte de l/ }).click();
  await page.locator('#annonce').fill("Appartement au 2e étage. DPE : conso 296 kWh/m²/an, 54 kg CO2/m²/an. Marseille 8e.");
  await page.getByRole('button', { name: 'Trouver les adresses' }).click();
  await page.waitForURL(/\/recherche/);
  await expect(page.getByRole('heading', { name: /On a compris ça/ })).toBeVisible();
  expect(paths).not.toContain('/login');

  // Saisie à la main : le parcours s'ouvre sans compte.
  await page.goto('/');
  await page.getByRole('link', { name: /Saisis les infos à la main/ }).click();
  await page.waitForURL(/\/recherche/);
  await expect(page.getByRole('heading', { name: /consommation/ })).toBeVisible();
  expect(paths).not.toContain('/login');
});

test('connexion exigée au lancement puis retour : les valeurs saisies sont conservées dans le brouillon', async ({ page }) => {
  await page.goto('/mentions-legales');
  await page.evaluate(
    (k) => window.sessionStorage.setItem(k, JSON.stringify({ raw: '', parsed: { conso: 148, ges: 32, etage: 0, arrondissement: '13004', surface: 54.98, confidence: 1 } })),
    DRAFT_KEY
  );
  await page.goto('/recherche');
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.waitForURL(/step=details/);
  await page.getByRole('button', { name: 'Voir les résultats' }).click();
  await page.waitForURL(/\/login\?/);
  const draft = JSON.parse((await page.evaluate((k) => window.sessionStorage.getItem(k), DRAFT_KEY)) ?? 'null');
  expect(draft.parsed).toMatchObject({ conso: 148, ges: 32, etage: 0, arrondissement: '13004', surface: 54.98 });
  // Après connexion (retour sur /recherche) : on reprend à l'écran de lancement, pas au récap.
  expect(draft.resume).toBeTruthy();
});
