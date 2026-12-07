import { test, expect, type Page } from '@playwright/test';

// Import par capture d'écran (lecture dans le navigateur).
// Lecteur factice injecté (globalThis.__CAPTURE_READER__, hors production
// seulement) pour la vitesse — sauf le dernier test, qui exécute le VRAI OCR
// sur une image synthétique dessinée ici (étiquettes inventées, aucune marque).

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const REL_OK = { consoKwh: 'ancre', gesKg: 'ancre', surface: 'ancre', etage: 'ancre', anneeConstruction: 'absent', dateDpe: 'absent', prix: 'absent', arrondissement: 'absent' };

function extracted(over: Record<string, unknown> = {}, rel: Record<string, string> = {}) {
  return {
    consoKwh: 172, gesKg: 26, surface: 50.1, etage: 5, anneeConstruction: null, dateDpe: null, prix: null, arrondissement: null,
    ...over,
    reliability: { ...REL_OK, ...rel },
  };
}

async function injectReader(page: Page, result: unknown) {
  await page.addInitScript((r) => {
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = { read: async () => r };
  }, result);
}

async function pasteImage(page: Page) {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'capture.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG_1X1.toString('base64'));
}

async function dropImage(page: Page) {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'capture.png', { type: 'image/png' }));
    const zone = document.querySelector('[data-testid=capture-dropzone]')!;
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, PNG_1X1.toString('base64'));
}

/** Rejoue le geste tant que la page n'est pas hydratée (next dev) : s'arrête dès que l'URL change. */
async function untilNavigated(page: Page, gesture: () => Promise<void>) {
  for (let i = 0; i < 20; i++) {
    try {
      await gesture();
      await page.waitForURL((u) => u.pathname !== '/', { timeout: 1500 });
      return;
    } catch {
      /* page pas encore hydratée : on réessaie */
    }
  }
  throw new Error('aucune navigation après le geste');
}

const DRAFT_KEY = 'ouestcebien:recherche-draft';

async function seedDraft(page: Page, draft: object) {
  await page.goto('/mentions-legales');
  await page.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, draft]);
  await page.goto('/recherche');
}

test('accueil : carte « Dépose une capture d’écran », texte de l’annonce en lien secondaire, aide en 3 étapes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Dépose une capture d.écran/ })).toBeVisible();
  await expect(page.locator('#annonce')).toHaveCount(0);
  await page.getByRole('button', { name: /Colle le texte de l/ }).click();
  await expect(page.locator('#annonce')).toBeVisible();
  await page.getByRole('button', { name: 'Comment faire ?' }).click();
  const help = page.getByTestId('capture-help');
  await expect(help.locator('li')).toHaveCount(3);
  await expect(help.locator('svg')).toBeVisible();
  // Fichier : JPEG/PNG/WebP uniquement (galerie sur mobile).
  await expect(page.getByTestId('capture-file')).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
});

test('aucun chiffre trouvé : message dédié, deux actions, aucune recherche lancée', async ({ page }) => {
  await injectReader(page, extracted({ consoKwh: null, gesKg: null, surface: null, etage: null }, { consoKwh: 'absent', gesKg: 'absent', surface: 'absent', etage: 'absent' }));
  await page.goto('/');
  await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
  const box = page.getByTestId('capture-nofigures');
  await expect(box).toContainText("On n'a pas trouvé les chiffres du diagnostic sur cette capture.");
  await expect(box).toContainText('kWh et en kg de CO₂');
  await expect(box.getByRole('button', { name: 'Refaire une capture' })).toBeVisible();
  await expect(box.getByRole('link', { name: 'Saisir à la main' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  expect(await page.evaluate((k) => window.sessionStorage.getItem(k), DRAFT_KEY)).toBeNull();
});

test('fichier non image (type MIME trompeur) : refusé par les octets magiques', async ({ page }) => {
  await injectReader(page, extracted());
  await page.goto('/');
  await page.setInputFiles('[data-testid=capture-file]', { name: 'faux.png', mimeType: 'image/png', buffer: Buffer.from('ceci est du texte, pas une image') });
  await expect(page.getByRole('status')).toContainText('JPEG, PNG ou WebP');
  expect(new URL(page.url()).pathname).toBe('/');
});

test('dépôt (drop) et collage (Ctrl+V) d’une image : brouillon enregistré, sans l’image', async ({ page }) => {
  for (const how of ['drop', 'paste'] as const) {
    await injectReader(page, extracted({ arrondissement: 4 }, { arrondissement: 'ancre' }));
    await page.goto('/');
    await untilNavigated(page, () => (how === 'drop' ? dropImage(page) : pasteImage(page)));
    // Public : le récap s'affiche directement, valeurs lues dans les champs, fiabilité signalée.
    await page.waitForURL(/\/recherche/);
    await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
    await expect(page.locator('#recap-conso')).toHaveValue('172');
    await expect(page.locator('#recap-ges')).toHaveValue('26');
    await expect(page.locator('#recap-etage')).toHaveValue('5');
    await expect(page.locator('#recap-arrondissement')).toHaveValue('4');
    await expect(page.locator('#recap-surface')).toHaveValue('50.1');
    await page.evaluate(() => window.sessionStorage.clear());
  }
});

test('récap capture : à vérifier / non lu signalés, valeurs éditables, « C’est bon » → questions manquantes seulement', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, surface: 54.98, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, consoKwh: 'repli', gesKg: 'repli', surface: 'ancre', etage: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
  const conso = page.getByTestId('recap-conso');
  await expect(conso).toContainText('à vérifier');
  await expect(page.getByTestId('recap-etage')).toContainText('non lu');
  await expect(page.getByTestId('recap-surface')).toContainText('lu');
  // Éditable : corriger la conso retire la mention « à vérifier ».
  await page.locator('#recap-conso').fill('150');
  await expect(conso).toContainText('modifié');
  await expect(conso).not.toContainText('à vérifier');
  await expect(page.getByRole('button', { name: 'Refaire une capture' })).toBeVisible();
  await page.screenshot({ path: 'test-results/recap-capture.png', fullPage: true });

  await page.getByRole('button', { name: "C'est bon" }).click();
  // conso, GES et surface connus ; l'étage est sur le récap (donc jamais redemandé) : seul le quartier reste.
  await page.waitForURL(/step=quartier/);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '1');
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuemax', '1');
});

test('récap capture : « Refaire une capture » ramène à l’accueil', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 148, ges: 32, confidence: 0.5 }, capture: { reliability: REL_OK } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: 'Refaire une capture' }).click();
  await page.waitForURL((u) => u.pathname === '/');
});

test('aucune requête sortante ne porte l’image ni ne vise un domaine externe pendant l’import', async ({ page }) => {
  await injectReader(page, extracted());
  await page.goto('/');
  const seen: { url: string; method: string; body: string | null }[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await untilNavigated(page, () => page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 }));
  await page.waitForURL(/\/recherche/);
  const base = new URL(page.url()).origin;
  for (const r of seen) {
    if (r.url.startsWith('blob:') || r.url.startsWith('data:')) continue;
    expect(r.url.startsWith(base), `requête hors origine : ${r.url}`).toBe(true);
    expect(r.method === 'GET' || r.method === 'HEAD', `${r.method} ${r.url}`).toBe(true);
    expect(r.body).toBeNull();
  }
});

test('OCR réel sur une image synthétique : valeurs lues, « à vérifier » en repli, rien ne sort du navigateur', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // Image dessinée ici : fausses étiquettes, aucune marque ni interface réelle.
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 420;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 900, 420);
    x.fillStyle = '#111';
    x.font = 'bold 28px Arial';
    x.fillText('Appartement 3 pièces 50,1 m²', 30, 50);
    x.font = '22px Arial';
    x.fillText('Étage 5/6', 30, 90);
    x.font = 'bold 64px Arial';
    x.fillText('148', 80, 230);
    x.fillText('|', 250, 230);
    x.fillText('32*', 290, 230);
    x.font = '20px Arial';
    x.fillText('kWh/m²/an', 75, 270);
    x.fillText('kg CO₂/m²/an', 270, 270);
    return c.toDataURL('image/png').split(',')[1];
  });
  const seen: { url: string; method: string; body: string | null }[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await untilNavigated(page, () =>
    page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
  );
  await page.waitForURL(/\/recherche/, { timeout: 90_000 });
  await expect(page.locator('#recap-conso')).toHaveValue('148');
  await expect(page.locator('#recap-ges')).toHaveValue('32');
  await expect(page.locator('#recap-etage')).toHaveValue('5');
  const base = new URL(page.url()).origin;
  expect(seen.filter((r) => !r.url.startsWith(base) && !r.url.startsWith('blob:') && !r.url.startsWith('data:'))).toEqual([]);
  expect(seen.filter((r) => r.method !== 'GET' && r.method !== 'HEAD')).toEqual([]);
  expect(seen.some((r) => r.url.includes('/ocr/v1/fra.traineddata.gz'))).toBe(true); // moteur auto-hébergé
});

test('capture sans surface : la surface devient une question avant « Dernière étape » ; l’étage n’est pas redemandé', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 172, ges: 26, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, surface: 'absent', etage: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  // Groupés : champs facultatifs non lus sous « Pour affiner (facultatif) », étage compris.
  const optional = page.getByTestId('recap-optional');
  await expect(optional).toContainText('Pour affiner (facultatif)');
  await expect(optional.locator('#recap-etage')).toBeVisible();
  await expect(optional.locator('#recap-surface')).toBeVisible();
  await page.getByRole('button', { name: "C'est bon" }).click();

  // Pas d'écran « À quel étage ? » : on passe directement au quartier (seule question restante avec la surface).
  await page.waitForURL(/step=quartier/);
  await expect(page.getByRole('heading', { name: /À quel étage/ })).toHaveCount(0);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuemax', '2'); // quartier, surface
  await page.locator('input[name="cp-13004"]').check();
  await page.getByRole('button', { name: 'Continuer' }).click();

  await page.waitForURL(/step=surface/);
  await expect(page.getByRole('heading', { name: /Quelle surface fait le logement/ })).toBeVisible();
  await expect(page.locator('body')).toContainText('la surface affine beaucoup le résultat');
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '2');
  await page.getByRole('button', { name: 'Je ne sais pas, passer' }).click();
  await page.waitForURL(/step=details/);
  await expect(page.locator('body')).toContainText('Dernière étape');
});

test('surface saisie à l’écran « Quelle surface » : conservée jusqu’à la dernière étape', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 172, ges: 26, arrondissement: '13004', confidence: 0.75 }, capture: { reliability: { ...REL_OK, surface: 'absent' } } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=surface/);
  await page.getByLabel('Surface en m²').fill('54,98');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.waitForURL(/step=details/);
  await expect(page.locator('input[value="54,98"]')).toHaveCount(1);
});

test('surface lue sur la capture : aucune question « surface »', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 172, ges: 26, surface: 50.1, arrondissement: '13004', confidence: 0.75 }, capture: { reliability: REL_OK } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=details/);
});

test('récap : titre sans « ? » orphelin, aide « à vérifier », date en sélecteur', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, dateDpe: '2026-05-19', confidence: 0.5 },
    capture: { reliability: { ...REL_OK, consoKwh: 'repli', gesKg: 'repli', dateDpe: 'ancre' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-check-help')).toContainText('à vérifier');
  await expect(page.locator('#recap-date')).toHaveAttribute('type', 'date');
  await expect(page.locator('#recap-date')).toHaveValue('2026-05-19');
  const h1 = await page.getByRole('heading', { level: 1 }).innerText();
  expect(h1).toMatch(/c'est bon \?$/);
  // Corriger les valeurs « à vérifier » retire l'aide.
  await page.locator('#recap-conso').fill('150');
  await page.locator('#recap-ges').fill('30');
  await expect(page.getByTestId('recap-check-help')).toHaveCount(0);
});
