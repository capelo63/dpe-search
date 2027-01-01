import { test, expect, type Page } from '@playwright/test';
import { aucuneLecture, signalerLecturesDiscordantes, noterLecture, parseCapture } from '../lib/capture/parser';
import { compactSvg } from './helpers/dpe-compact';
import sharp from 'sharp';

// Lecture douteuse d'une capture. Images SYNTHÉTIQUES (valeurs inventées) : aucune vraie capture.

const lecture = (conso: number | null, ges: number | null) => {
  const r = parseCapture({ width: 100, height: 100, words: [] });
  r.extracted.consoKwh = conso;
  r.extracted.gesKg = ges;
  if (conso != null) r.extracted.reliability.consoKwh = 'ancre';
  if (ges != null) r.extracted.reliability.gesKg = 'ancre';
  return r;
};

test.describe('unitaire : lectures discordantes', () => {
  test('deux lectures différentes : « à vérifier », toutes les valeurs lues gardées pour le message', () => {
    const vues = aucuneLecture();
    noterLecture(vues, lecture(335, 12));
    noterLecture(vues, lecture(445, 12));
    const out = signalerLecturesDiscordantes(lecture(445, 12), vues);
    expect([out.extracted.consoKwh, out.extracted.reliability.consoKwh, out.extracted.lecturesDouteuses?.consoKwh]).toEqual([445, 'repli', [445, 335]]);
    expect([out.extracted.gesKg, out.extracted.reliability.gesKg, out.extracted.lecturesDouteuses?.gesKg]).toEqual([12, 'ancre', undefined]);
  });
  test('chiffre tronqué ou nombres collés : pas un désaccord', () => {
    const vues = aucuneLecture();
    noterLecture(vues, lecture(228.44, 1));
    noterLecture(vues, lecture(228, 12));
    const out = signalerLecturesDiscordantes(lecture(228, 12), vues);
    expect([out.extracted.consoKwh, out.extracted.gesKg, out.extracted.lecturesDouteuses]).toEqual([228, 12, undefined]);
  });
  test('lectures d’accord, ou une seule lecture : rien ne change', () => {
    const vues = aucuneLecture();
    noterLecture(vues, lecture(228, null));
    noterLecture(vues, lecture(228, 44));
    const out = signalerLecturesDiscordantes(lecture(228, 44), vues);
    expect([out.extracted.consoKwh, out.extracted.gesKg, out.extracted.lecturesDouteuses]).toEqual([228, 44, undefined]);
  });
});

async function accueil(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => {
    const z = document.querySelector('[data-testid=capture-dropzone]');
    return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
  });
}

test('récapitulatif : une consommation douteuse est signalée « à vérifier », avec les deux lectures', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(() => {
    const rel = { consoKwh: 'repli', gesKg: 'ancre', surface: 'absent', etage: 'absent', anneeConstruction: 'absent', dateDpe: 'absent', arrondissement: 'absent', codePostal: 'absent', typeBien: 'absent' };
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = {
      read: async () => ({ consoKwh: 445, gesKg: 12, surface: null, etage: null, anneeConstruction: null, dateDpe: null, arrondissement: null, codePostal: null, typeBien: null, reliability: rel, lecturesDouteuses: { consoKwh: [445, 335] } }),
    };
  });
  await accueil(page);
  await page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#fff' } }).png().toBuffer() });
  await page.waitForURL(/\/recherche/);
  await expect(page.locator('#recap-conso')).toHaveValue('445');
  await expect(page.locator('#recap-ges')).toHaveValue('12');
  await expect(page.getByTestId('recap-doute-conso')).toHaveText("Lecture incertaine (445 ou 335) : vérifie la valeur sur l'annonce, ou saisis-la.");
  await expect(page.getByTestId('recap-conso')).toContainText('à vérifier');
  await expect(page.getByTestId('recap-missing-figures')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.locator('#recap-conso').fill('335');
  await expect(page.getByTestId('recap-doute-conso')).toHaveCount(0);
});

test.describe('OCR réel : gros chiffres à côté d’une flèche foncée (335 se lisait 445 ou 345)', () => {
  for (const echelle of [1, 1.5, 2]) {
    test(`×${echelle}`, async ({ page }) => {
      test.setTimeout(240_000);
      const svg = compactSvg({ conso: '335', ges: '12', classe: 'F', echelle }).replace(/#ee8235|#3c4163/g, '#222222');
      const buffer = await sharp(Buffer.from(svg)).flatten({ background: '#fff' }).png().toBuffer();
      await accueil(page);
      await page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer });
      await page.waitForURL(/\/recherche/, { timeout: 120_000 });
      await expect(page.locator('#recap-conso')).toHaveValue('335');
      await expect(page.locator('#recap-ges')).toHaveValue('12');
    });
  }
});
