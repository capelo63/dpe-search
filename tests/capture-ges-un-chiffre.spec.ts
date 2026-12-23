import { test, expect } from '@playwright/test';
import { synthImage, type SynthOptions } from './helpers/dpe-synth';
import { noteMarkerRead, classOf } from '../lib/capture/parser';

// Émissions de GES à un chiffre suivies d'un renvoi (« 8* »). Toutes les images sont SYNTHÉTIQUES (valeurs inventées,
// générées par script) : aucune vraie capture, aucune vraie annonce, aucune vraie adresse.

test.describe('unitaire : renvoi collé à un chiffre', () => {
  test('noteMarkerRead : « 8* » relu « 87 » = renvoi lu comme un chiffre ; les vraies lectures ne sont pas touchées', () => {
    expect(noteMarkerRead('8*', '87')).toBe(true);
    expect(noteMarkerRead('8×', '81')).toBe(true);
    expect(noteMarkerRead('29*', '297')).toBe(true);
    expect(noteMarkerRead('8*', '8')).toBe(false);
    expect(noteMarkerRead('8*', '87 ')).toBe(false);
    expect(noteMarkerRead('8*', '97')).toBe(false); // le premier chiffre diffère : autre lecture, traitée comme avant
    expect(noteMarkerRead('87', '877')).toBe(false); // pas de renvoi dans le texte d'origine
    expect(noteMarkerRead('8', '87')).toBe(false);
  });
  test('seuils de classe GES (A ≤ 6, B 7–11, C 12–30, D 31–50, E 51–70, F 71–100, G > 100) et énergie', () => {
    const ges: [number, string][] = [[6, 'A'], [7, 'B'], [8, 'B'], [11, 'B'], [12, 'C'], [30, 'C'], [31, 'D'], [50, 'D'], [51, 'E'], [70, 'E'], [71, 'F'], [87, 'F'], [100, 'F'], [101, 'G']];
    for (const [v, c] of ges) expect(classOf('ges', v), `GES ${v}`).toBe(c);
    const conso: [number, string][] = [[70, 'A'], [71, 'B'], [110, 'B'], [180, 'C'], [228, 'D'], [250, 'D'], [330, 'E'], [420, 'F'], [421, 'G']];
    for (const [v, c] of conso) expect(classOf('conso', v), `énergie ${v}`).toBe(c);
  });
});

async function lire(page: import('@playwright/test').Page, o: SynthOptions) {
  const buffer = await synthImage(o);
  // Le serveur de développement peut recharger la page à sa première compilation : un second essai reprend à zéro.
  for (let essai = 0; ; essai++) {
    await page.goto('/');
    await page.waitForFunction(() => {
      const z = document.querySelector('[data-testid=capture-dropzone]');
      return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
    });
    await page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer });
    try {
      await page.waitForURL(/\/recherche/, { timeout: essai === 0 ? 45_000 : 90_000 });
      return;
    } catch (e) {
      if (essai >= 1) throw e;
    }
  }
}

const police = (f: string) => f;
const CAS: { nom: string; o: SynthOptions; conso: string; ges: string; sure?: boolean }[] = [
  { nom: '« 8* » (un chiffre + renvoi), D/B', o: { conso: '228', ges: '8*', classeEnergie: 'D', classeGes: 'B' }, conso: '228', ges: '8' },
  { nom: '« 8* » en DejaVu Serif, échelle 0,75 (renvoi relu « 7 ») : 8 à vérifier, jamais 87', o: { conso: '228', ges: '8*', classeEnergie: 'D', classeGes: 'B', echelle: 0.75, police: police("'DejaVu Serif', serif") }, conso: '228', ges: '8', sure: false },
  { nom: '« 29* » (deux chiffres + renvoi), C', o: { conso: '146', ges: '29*', classeEnergie: 'C', classeGes: 'C' }, conso: '146', ges: '29' },
  { nom: '« 26 » sans renvoi', o: { conso: '172', ges: '26', classeEnergie: 'C', classeGes: 'C', echelle: 1.5 }, conso: '172', ges: '26' },
  { nom: '« 112* » (trois chiffres + renvoi), G', o: { conso: '450', ges: '112*', classeEnergie: 'G', classeGes: 'G' }, conso: '450', ges: '112' },
];

test.describe('OCR réel sur images synthétiques à deux jauges', () => {
  for (const c of CAS) {
    test(c.nom, async ({ page }) => {
      test.setTimeout(150_000);
      await lire(page, c.o);
      await expect(page.locator('#recap-conso')).toHaveValue(c.conso);
      await expect(page.locator('#recap-ges')).toHaveValue(c.ges);
      if (c.sure === false) await expect(page.getByTestId('recap-ges')).toContainText('à vérifier');
    });
  }

  // Classes E et A non couvertes ici : sur ces images synthétiques la lecture est limitée par l'OCR (voir le rapport de la PR).
  const CLASSES: [string, string, string, string, string][] = [
    ['G', '450', '120', 'G', 'G'], ['F', '380', '85', 'F', 'F'], ['D', '228', '40', 'D', 'D'], ['C', '150', '20', 'C', 'C'], ['B', '90', '8', 'B', 'B'],
  ];
  test('classes G, F, D, C, B : valeurs lues avec leur renvoi', async ({ page }) => {
    test.setTimeout(600_000);
    for (const [, conso, ges, ce, cg] of CLASSES) {
      await lire(page, { conso, ges: `${ges}*`, classeEnergie: ce, classeGes: cg, echelle: 1.5 });
      await expect(page.locator('#recap-conso'), `conso ${conso}`).toHaveValue(conso);
      await expect(page.locator('#recap-ges'), `ges ${ges}`).toHaveValue(ges);
    }
  });
});
