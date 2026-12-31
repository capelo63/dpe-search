import { test, expect } from '@playwright/test';
import { dateHeureParis, libellesRecherches, type CriteresRecherche } from '../lib/libelle-recherche';

// Libellés des recherches. Dates et critères synthétiques.
const r = (id: string, createdAt: string, plus: Partial<CriteresRecherche> = {}): CriteresRecherche => ({
  id,
  createdAt,
  surfaceMin: null,
  surfaceMax: null,
  etageMin: null,
  anneeConstruction: null,
  dateDpe: null,
  consoEpMin: 180,
  emissionGesMin: 30,
  energieFinaleKwh: null,
  nbNiveaux: null,
  typeBien: null,
  ...plus,
});
const libelles = (...liste: CriteresRecherche[]) => [...libellesRecherches(liste)].sort(([a], [b]) => a.localeCompare(b)).map(([, l]) => l);
const surface = (m: number) => ({ surfaceMin: m * 0.85, surfaceMax: m * 1.15 });

test('date et heure à Paris : près de minuit, le jour est celui de Paris, été comme hiver', () => {
  expect(dateHeureParis('2026-12-31T23:30:00Z')).toBe('1er janvier 2027 à 00:30');
  expect(dateHeureParis('2026-12-31T22:59:00Z')).toBe('31 décembre 2026 à 23:59');
  expect(dateHeureParis('2026-06-30T22:05:00+00:00')).toBe('1er juillet 2026 à 00:05');
});

test('changement d’heure : l’heure sautée au printemps, et les deux 02:30 de l’automne distingués', () => {
  expect(dateHeureParis('2026-03-29T00:59:00Z')).toBe('29 mars 2026 à 01:59');
  expect(dateHeureParis('2026-03-29T01:00:00Z')).toBe('29 mars 2026 à 03:00');
  expect(dateHeureParis('2026-10-25T00:30:00Z')).toBe("25 octobre 2026 à 02:30 (heure d'été)");
  expect(dateHeureParis('2026-10-25T01:30:00Z')).toBe("25 octobre 2026 à 02:30 (heure d'hiver)");
  expect(dateHeureParis('2026-10-25T02:30:00Z')).toBe('25 octobre 2026 à 03:30');
});

test('la surface n’apparaît que si elle a été saisie ; aucun autre critère tant que les libellés diffèrent', () => {
  expect(libelles(r('a', '2026-12-05T10:00:00Z', { ...surface(64), etageMin: 2 }), r('b', '2026-12-05T10:01:00Z', { etageMin: 3 }), r('c', '2026-12-05T10:00:00Z', surface(70.5)))).toEqual([
    '5 décembre 2026 à 11:00 · 64 m²',
    '5 décembre 2026 à 11:01',
    '5 décembre 2026 à 11:00 · 70,5 m²',
  ]);
});

test('même minute, même surface : seuls les critères qui diffèrent sont ajoutés', () => {
  const base = '2026-12-05T10:00:00Z';
  expect(libelles(r('a', base, { etageMin: 0, anneeConstruction: 1975 }), r('b', base, { etageMin: 3, anneeConstruction: 1975 }))).toEqual([
    '5 décembre 2026 à 11:00 · Rez-de-chaussée',
    '5 décembre 2026 à 11:00 · Étage 3',
  ]);
  expect(libelles(r('a', base, { anneeConstruction: 1975, dateDpe: '2026-01-02' }), r('b', base, { consoEpMin: 190 }))).toEqual([
    '5 décembre 2026 à 11:00 · construit en 1975 · DPE du 02/01/2026 · 180 kWh/m²/an',
    '5 décembre 2026 à 11:00 · sans année · sans date de DPE · 190 kWh/m²/an',
  ]);
});

test('rien ne les sépare : numérotées de la plus ancienne à la plus récente', () => {
  expect(libelles(r('a', '2026-12-05T10:00:40Z'), r('b', '2026-12-05T10:00:10Z'))).toEqual(['5 décembre 2026 à 11:00 · n° 2', '5 décembre 2026 à 11:00 · n° 1']);
});

test('ce qui est affiché à côté (lieu) suffit à distinguer : rien n’est ajouté', () => {
  const liste = [r('a', '2026-12-05T10:00:00Z'), r('b', '2026-12-05T10:00:00Z')];
  expect([...libellesRecherches(liste, (x) => x.id).values()]).toEqual(['5 décembre 2026 à 11:00', '5 décembre 2026 à 11:00']);
});
