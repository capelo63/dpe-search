import { test, expect } from '@playwright/test';
import { popupHtml, escapeHtml } from '../lib/carte-popup';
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

  test('escapeHtml', () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});
