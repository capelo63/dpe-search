import { test, expect } from '@playwright/test';
import { districtLabel, resultsHeading } from '../lib/copy';

// Titre de l'écran résultats : calculé à partir des candidats retournés.
// Test pur (pas de navigateur ni de Supabase : la page est rendue côté
// serveur à partir de la base).

test('un seul arrondissement : « ce quartier » + son nom', () => {
  expect(resultsHeading(['13004', '13004'], false)).toEqual({
    title: 'Le bien est dans ce quartier !',
    district: 'Marseille 4e',
  });
  expect(districtLabel('13001')).toBe('Marseille 1er');
});

test('plusieurs arrondissements : « le quartier », sans nom', () => {
  expect(resultsHeading(['13004', '13005'], false)).toEqual({
    title: 'Le bien est dans le quartier !',
    district: null,
  });
});

test('« Tout Marseille » : « le quartier », même si tous les candidats sont dans le même arrondissement', () => {
  expect(resultsHeading(['13008'], true)).toEqual({
    title: 'Le bien est dans le quartier !',
    district: null,
  });
});

test('code postal inconnu : jamais de nom inventé', () => {
  expect(districtLabel('75001')).toBeNull();
  expect(resultsHeading(['75001'], false).district).toBeNull();
});
