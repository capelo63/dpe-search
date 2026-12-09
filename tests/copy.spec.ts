import { test, expect } from '@playwright/test';
import { COPY, districtLabel, resultsSubtitle } from '../lib/copy';

// Écran résultats : titre unique, sous-titre calculé à partir des candidats
// retournés. Tests purs (pas de navigateur ni de Supabase : la page est
// rendue côté serveur à partir de la base).

test('titre unique des résultats', () => {
  expect(COPY.results.title).toBe('Le bien is in the quartier !');
});

test('un seul arrondissement : « Marseille 4e · N adresses probables »', () => {
  expect(resultsSubtitle(['13004', '13004'], false)).toBe('Marseille 4e · 2 adresses probables');
  expect(resultsSubtitle(['13001'], false)).toBe('Marseille 1er · 1 adresse probable');
});

test('plusieurs arrondissements : décompte seul', () => {
  expect(resultsSubtitle(['13004', '13005', '13005'], false)).toBe('3 adresses probables');
});

test('« Tout Marseille » : décompte seul, même avec un seul arrondissement', () => {
  expect(resultsSubtitle(['13008'], true)).toBe('1 adresse probable');
});

test('code postal inconnu : jamais de nom inventé', () => {
  expect(districtLabel('75001')).toBeNull();
  expect(resultsSubtitle(['75001'], false)).toBe('1 adresse probable');
});

// Retour de connexion : `connecte=1` seulement vers /recherche.
import { withConnected } from '../lib/safe-redirect';
test('withConnected : ajoute connecte=1 vers /recherche uniquement', () => {
  expect(withConnected('/recherche')).toBe('/recherche?connecte=1');
  expect(withConnected('/recherche?queryId=abc')).toBe('/recherche?queryId=abc&connecte=1');
  expect(withConnected('/historique')).toBe('/historique');
  expect(withConnected('/shortlist/x?total=3')).toBe('/shortlist/x?total=3');
});
