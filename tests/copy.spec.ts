import { test, expect } from '@playwright/test';
import { COPY, districtLabel, dominantDistrict, levelCount, resultsSubtitle } from '../lib/copy';

// Écran résultats : titre unique, sous-titre calculé à partir des candidats
// retournés. Tests purs (pas de navigateur ni de Supabase : la page est
// rendue côté serveur à partir de la base).

test('titre unique des résultats', () => {
  expect(COPY.results.title).toBe('Le bien is in the quartier !');
});

const codes = (cp: string, n: number) => Array.from({ length: n }, () => cp);

test('décompte accordé selon le niveau (singulier / pluriel), jamais « probable » pour un autre niveau', () => {
  expect(levelCount('tres_probable', 1)).toBe('1 adresse très probable');
  expect(levelCount('tres_probable', 3)).toBe('3 adresses très probables');
  expect(levelCount('possible', 1)).toBe('1 adresse possible');
  expect(levelCount('possible', 24)).toBe('24 adresses possibles');
  expect(levelCount('peu_probable', 1)).toBe('1 adresse peu probable');
  expect(levelCount('peu_probable', 5)).toBe('5 adresses peu probables');
  expect(levelCount('possible', 24)).not.toMatch(/(^|\s)probables?$/);
});

test('sous-titre : arrondissement devant le décompte seulement s’il est dominant (≥ 90 %)', () => {
  expect(resultsSubtitle('tres_probable', ['13004', '13004'])).toBe('Marseille 4e · 2 adresses très probables');
  expect(resultsSubtitle('tres_probable', ['13001'])).toBe('Marseille 1er · 1 adresse très probable');
  expect(resultsSubtitle('possible', ['13004', '13005', '13005'])).toBe('3 adresses possibles');
  // Seuil : 9 sur 10 = 90 % -> affiché ; 89 sur 100 -> non ; 91 sur 100 -> oui.
  expect(resultsSubtitle('possible', [...codes('13004', 9), '13005'])).toBe('Marseille 4e · 10 adresses possibles');
  expect(resultsSubtitle('possible', [...codes('13004', 89), ...codes('13005', 11)])).toBe('100 adresses possibles');
  expect(resultsSubtitle('possible', [...codes('13004', 91), ...codes('13005', 9)])).toBe('Marseille 4e · 100 adresses possibles');
  // Aucune adresse : pas d'arrondissement.
  expect(dominantDistrict([])).toBeNull();
});

test('arrondissements de Marseille, Paris et Lyon ; tout autre code postal : jamais de nom inventé', () => {
  expect(districtLabel('13004')).toBe('Marseille 4e');
  expect(districtLabel('75001')).toBe('Paris 1er');
  expect(districtLabel('75015')).toBe('Paris 15e');
  expect(districtLabel('75116')).toBe('Paris 16e');
  expect(districtLabel('69003')).toBe('Lyon 3e');
  expect(districtLabel('69100')).toBeNull(); // Villeurbanne
  expect(districtLabel('33000')).toBeNull();
  expect(resultsSubtitle('tres_probable', ['33000'])).toBe('1 adresse très probable');
  expect(resultsSubtitle('tres_probable', ['75015', '75015'])).toBe('Paris 15e · 2 adresses très probables');
});

// Retour de connexion : `connecte=1` seulement vers /recherche.
import { withConnected } from '../lib/safe-redirect';
test('withConnected : ajoute connecte=1 vers /recherche uniquement', () => {
  expect(withConnected('/recherche')).toBe('/recherche?connecte=1');
  expect(withConnected('/recherche?queryId=abc')).toBe('/recherche?queryId=abc&connecte=1');
  expect(withConnected('/historique')).toBe('/historique');
  expect(withConnected('/shortlist/x?total=3')).toBe('/shortlist/x?total=3');
});
