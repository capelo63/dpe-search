import { test, expect, type Page } from '@playwright/test';
import { synthImage } from './helpers/dpe-synth';
import { petitImage } from './helpers/dpe-petit';
import { fillFromRescue, parseCapture } from '../lib/capture/parser';
import { cleanForRescue, rescueFactor } from '../lib/capture/preprocess';

// Petites captures de DPE. Images SYNTHÉTIQUES (valeurs inventées, générées par script) : aucune vraie capture.

test.describe('unitaire : lecture de secours', () => {
  const vide = () => parseCapture({ width: 100, height: 100, words: [] });
  const secours = (champs: Partial<Record<'consoKwh' | 'gesKg', [number, string]>>) => {
    const r = vide();
    for (const [f, [v, why]] of Object.entries(champs) as ['consoKwh' | 'gesKg', [number, string]][]) {
      r.extracted[f] = v;
      r.extracted.reliability[f] = 'ancre';
      r.decisions = r.decisions.map((d) => (d.field === f ? { ...d, value: v, reliability: 'ancre', why } : d));
    }
    return r;
  };
  test('comble les champs vides, toujours « à vérifier »', () => {
    const out = fillFromRescue(vide(), secours({ consoKwh: [172, 'chiffre au-dessus de l’unité'], gesKg: [26, 'chiffre au-dessus de l’unité'] }));
    expect([out.extracted.consoKwh, out.extracted.gesKg]).toEqual([172, 26]);
    expect([out.extracted.reliability.consoKwh, out.extracted.reliability.gesKg]).toEqual(['repli', 'repli']);
    expect(out.rescued).toBe(true);
  });
  test('refuse une valeur sans unité, contraire à la classe, ou un couple incohérent', () => {
    for (const why of ['aucune lecture ancrée : plus grand nombre du panneau, à vérifier', 'chiffre au-dessus de l’unité ; classe B lue mais 87 relève de la classe F : à vérifier'])
      expect(fillFromRescue(vide(), secours({ gesKg: [87, why] })).extracted.gesKg, why).toBeNull();
    const inc = fillFromRescue(vide(), secours({ consoKwh: [26, 'unité'], gesKg: [172, 'unité'] }));
    expect([inc.extracted.consoKwh, inc.extracted.gesKg, inc.rescued]).toEqual([null, null, false]);
  });
  test('cleanForRescue : les aplats de couleur et les longs traits deviennent blancs, l’encre reste', () => {
    const w = 60, h = 3;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    const set = (x: number, y: number, r: number, g: number, b: number) => data.set([r, g, b, 255], (y * w + x) * 4);
    set(0, 0, 250, 200, 10); // jaune
    for (let x = 0; x < w; x++) set(x, 1, 20, 20, 20); // long trait
    set(5, 2, 20, 20, 20); // point d'encre
    cleanForRescue(data, w, h, 40);
    const at = (x: number, y: number) => data[(y * w + x) * 4];
    expect([at(0, 0), at(30, 1), at(5, 2)]).toEqual([255, 255, 20]);
  });
  test('rescueFactor : jamais de réduction, plafonds conservés', () => {
    expect(rescueFactor(5000, 1000, 2400)).toBe(1);
    expect(rescueFactor(1200, 400, 2400)).toBeCloseTo(2, 5);
    expect(rescueFactor(1200, 1200, 2400)).toBeLessThanOrEqual(Math.sqrt(14_000_000 / (1200 * 1200)));
  });
});

async function lire(page: Page, buffer: Buffer): Promise<number> {
  // Le serveur de développement peut recharger la page à sa première compilation : un second essai reprend à zéro.
  for (let essai = 0; ; essai++) {
    await page.goto('/');
    await page.waitForFunction(() => {
      const z = document.querySelector('[data-testid=capture-dropzone]');
      return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
    });
    const t0 = Date.now();
    await page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer });
    try {
      await page.waitForURL(/\/recherche/, { timeout: essai === 0 ? 60_000 : 120_000 });
      return Date.now() - t0;
    } catch (e) {
      if (essai >= 1) throw e;
    }
  }
}

test.describe('OCR réel : largeurs 400, 620, 900 et 1400 px', () => {
  for (const largeur of [400, 620, 900, 1400]) {
    test(`jauges à cadres et barres colorées, ${largeur} px`, async ({ page }) => {
      test.setTimeout(240_000);
      const ms = await lire(page, await synthImage({ conso: '172', ges: '26', classeEnergie: 'C', classeGes: 'C', echelle: largeur / 760 }));
      console.log(`[petites captures] jauges ${largeur} px : ${ms} ms`);
      await expect(page.locator('#recap-conso')).toHaveValue('172');
      await expect(page.locator('#recap-ges')).toHaveValue('26');
    });

    test(`case à deux compartiments (consommation | émissions), ${largeur} px`, async ({ page }) => {
      test.setTimeout(240_000);
      const ms = await lire(page, await petitImage({ largeur, conso: '193', ges: '9*', classeEnergie: 'D', classeGes: 'B', colle: true, trait: 3, coin: 6 }));
      console.log(`[petites captures] case ${largeur} px : ${ms} ms`);
      await expect(page.locator('#recap-conso')).toHaveValue('193');
      await expect(page.locator('#recap-ges')).toHaveValue('9');
    });
  }
});
