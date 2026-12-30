import { test, expect } from '@playwright/test';
import { compterParAdresse, type LigneStatut } from '../lib/historique-compte';

// Comptes de « Mes recherches » : par adresse. Valeurs synthétiques.
const ligne = (status: string, n: number, plus: Partial<LigneStatut> = {}): LigneStatut => ({
  query_id: 'q1',
  status,
  identifiant_ban: `00000_0000_${String(n).padStart(5, '0')}`,
  adresse: `${n} rue Fictive`,
  latitude: 48.85,
  longitude: 2.35,
  ...plus,
});

test('une carte à plusieurs diagnostics compte pour une adresse', () => {
  const comptes = compterParAdresse([ligne('confirme', 1), ligne('confirme', 1), ligne('confirme', 1), ligne('ecarte', 2), ligne('ecarte', 2), ligne('a_verifier', 3)]);
  expect(comptes.get('q1')).toEqual({ confirme: 1, ecarte: 1, a_verifier: 1 });
});

test('statuts différents sur une même adresse : « Gardée » l’emporte, quel que soit l’ordre', () => {
  for (const statuts of [['confirme', 'ecarte', 'a_verifier'], ['a_verifier', 'ecarte', 'confirme']]) {
    expect(compterParAdresse(statuts.map((s) => ligne(s, 1))).get('q1')).toEqual({ confirme: 1 });
  }
});

test('chaque recherche est comptée à part ; sans identifiant, l’adresse sert de clé ; deux positions = deux cartes', () => {
  const comptes = compterParAdresse([
    ligne('confirme', 1),
    ligne('confirme', 1, { query_id: 'q2' }),
    ligne('a_verifier', 4, { identifiant_ban: null }),
    ligne('a_verifier', 4, { identifiant_ban: null }),
    ligne('a_verifier', 5, { identifiant_ban: null }),
    ligne('a_verifier', 6),
    ligne('a_verifier', 6, { latitude: 48.86 }),
  ]);
  expect(comptes.get('q1')).toEqual({ confirme: 1, a_verifier: 4 });
  expect(comptes.get('q2')).toEqual({ confirme: 1 });
});
