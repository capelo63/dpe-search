import { test, expect } from '@playwright/test';
import { popupHtml, escapeHtml } from '../lib/carte-popup';
import { fullAddress } from '../lib/format-address';
import type { ScoredCandidate } from '../lib/scoring';

// Gabarit HTML du popup de la carte : toute valeur injectée est échappée, les liens sortants sont sécurisés.
const base = {
  adresse: '12 rue <img src=x onerror=alert(1)> "Test"',
  latitude: 45.77,
  longitude: 3.08,
  consoEp: 150,
  emissionGes: 30,
  bdnbNbNiveau: 3,
  bdnbNbLots: 12,
} as unknown as ScoredCandidate;

test.describe('popup de la carte', () => {
  test('les valeurs injectées sont échappées', () => {
    const html = popupHtml(base, 1);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  test('valeurs numériques, texte et attributs de lien échappés même en cas de contenu inattendu', () => {
    const hostile = { ...base, consoEp: '<b>1</b>', bdnbNbLots: '"><script>x</script>', latitude: '1"><i>', longitude: 2 } as unknown as ScoredCandidate;
    const html = popupHtml(hostile, 2);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>1');
    expect(html).not.toContain('<i>');
  });

  test('chaque lien sortant porte rel="noopener noreferrer"', () => {
    const html = popupHtml({ ...base, adresse: '12 rue de la Paix' } as ScoredCandidate, 1);
    const liens = html.match(/<a [^>]*>/g) ?? [];
    expect(liens.length).toBeGreaterThanOrEqual(2);
    for (const l of liens) {
      expect(l).toContain('target="_blank"');
      expect(l).toContain('rel="noopener noreferrer"');
    }
  });

  test('Pappers : carte centrée sur la position, sans recherche par adresse', () => {
    const html = popupHtml({ ...base, adresse: '12 rue de la Paix' } as ScoredCandidate, 1);
    expect(html).toContain('href="https://immobilier.pappers.fr/?lat=45.77&amp;lon=3.08&amp;z=19&amp;parcelles=true"');
    expect(html).not.toContain('recherche?q=');
  });

  test('sans position exploitable : pas de lien Pappers', () => {
    for (const [latitude, longitude] of [[null, null], [0, 0], [-5.98, -1.36]]) {
      const html = popupHtml({ ...base, latitude, longitude } as ScoredCandidate, 1);
      expect(html).not.toContain('pappers.fr');
    }
  });

  test('adresse à copier : numéro, rue, code postal, commune', () => {
    expect(fullAddress('7 boulevard velten 13004 marseille')).toBe('7 Boulevard Velten, 13004 Marseille');
    expect(fullAddress('rue des essais 63000 clermont-ferrand')).toBe('Rue des Essais, 63000 Clermont-Ferrand');
    expect(fullAddress('3 quai de la poste 62200 boulogne-sur-mer')).toBe('3 Quai de la Poste, 62200 Boulogne-sur-Mer');
    expect(fullAddress('12 rue de la paix', '75002')).toBe('12 Rue de la Paix, 75002');
  });

  test('escapeHtml', () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});
