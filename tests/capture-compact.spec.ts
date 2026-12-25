import { test, expect, type Page } from '@playwright/test';
import { compactImage, type CompactOptions } from './helpers/dpe-compact';
import { mergeParse, parseCapture } from '../lib/capture/parser';
import { rereadScale } from '../lib/capture/preprocess';
import type { OcrWord } from '../lib/capture/types';

// Format compact d'un diagnostic (deux cases côte à côte, flèche de classe sans échelle). Images et mots SYNTHÉTIQUES, valeurs
// inventées : aucune vraie capture.

const mot = (text: string, x0: number, y0: number, x1: number, y1: number, conf = 95): OcrWord => ({ text, x0, y0, x1, y1, conf });
const texte = (y: number) => 'Montant estimé des dépenses annuelles pour un usage standard'.split(' ').map((t, i) => mot(t, 100 + i * 90, y, 170 + i * 90, y + 18));
const lecture = (words: OcrWord[]) => parseCapture({ width: 1400, height: 1000, words });
const unites = [mot('kWh/m².an', 784, 778, 869, 800, 40), mot('kgCO₂/m².an', 900, 778, 995, 800, 40)];

test.describe('unitaire', () => {
  test('dernier chiffre collé au trait du cadre (« 27 » + « 0| ») : la consommation est recollée', () => {
    const out = lecture([mot('27', 785, 732, 832, 772), mot('0|', 842, 723, 883, 801, 59), mot('68*', 904, 732, 983, 772), ...unites, ...texte(940), ...texte(970)]);
    expect([out.extracted.consoKwh, out.extracted.gesKg]).toEqual([270, 68]);
  });

  test('fusion des deux passes : une valeur sans unité, inférieure ou égale au GES, est laissée vide', () => {
    const base = lecture([]);
    const passe = (champ: 'consoKwh' | 'gesKg', v: number, why: string) => {
      const r = structuredClone(base);
      r.extracted[champ] = v;
      r.extracted.reliability[champ] = 'repli';
      r.decisions = r.decisions.map((d) => (d.field === champ ? { ...d, value: v, reliability: 'repli', why } : d));
      return r;
    };
    const out = mergeParse(passe('gesKg', 44, 'chiffre au-dessus de l’unité'), passe('consoKwh', 44, 'aucune lecture ancrée : plus grand nombre du panneau, à vérifier'));
    expect([out.extracted.consoKwh, out.extracted.gesKg]).toEqual([null, 44]);
    expect(out.extracted.reliability.consoKwh).toBe('absent');
  });

  test('relecture : agrandissement inchangé jusqu’à 66 px, réduit pour les grands chiffres', () => {
    expect([rereadScale(20), rereadScale(39), rereadScale(40), rereadScale(66)]).toEqual([4, 4, 3, 3]);
    expect(rereadScale(100)).toBe(2);
    expect(rereadScale(400)).toBe(1);
  });
});

async function lire(page: Page, buffer: Buffer): Promise<void> {
  // Le serveur de développement peut recharger la page à sa première compilation : un second essai reprend à zéro.
  for (let essai = 0; ; essai++) {
    await page.goto('/');
    await page.waitForFunction(() => {
      const z = document.querySelector('[data-testid=capture-dropzone]');
      return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
    });
    await page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer });
    try {
      await page.waitForURL(/\/recherche/, { timeout: essai === 0 ? 60_000 : 120_000 });
      return;
    } catch (e) {
      if (essai >= 1) throw e;
    }
  }
}

test.describe('OCR réel : format compact', () => {
  const cas: { nom: string; o: CompactOptions }[] = [
    { nom: 'classe D, taille d’origine', o: { conso: '228', ges: '44', classe: 'D' } },
    { nom: 'classe E, ×1,5', o: { conso: '287', ges: '59', classe: 'E', echelle: 1.5 } },
    { nom: 'classe D, ×2 (double densité)', o: { conso: '228', ges: '44', classe: 'D', echelle: 2 } },
    { nom: 'classe C avec ligne d’énergie finale, ×1,5', o: { conso: '142', ges: '19', classe: 'C', finale: '131', echelle: 1.5 } },
    { nom: 'classe E au milieu d’une page blanche', o: { conso: '287', ges: '59', classe: 'E', page: { largeur: 1366, hauteur: 768 } } },
  ];
  for (const { nom, o } of cas) {
    test(nom, async ({ page }) => {
      test.setTimeout(240_000);
      await lire(page, await compactImage(o));
      await expect(page.locator('#recap-conso')).toHaveValue(o.conso);
      await expect(page.locator('#recap-ges')).toHaveValue(o.ges);
    });
  }
});
