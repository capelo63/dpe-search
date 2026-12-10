import { test, expect } from '@playwright/test';
import { CANDIDATE_OPTIONAL_COLUMNS, QUERY_OPTIONAL_COLUMNS, isMissingColumnError, missingColumn, stripColumns } from '../lib/optional-columns';

test.describe('Colonnes facultatives : repli d’insertion', () => {
  test('reconnaît 42703 et PGRST204 désignant une colonne facultative, rien d’autre', () => {
    expect(isMissingColumnError({ code: 'PGRST204', message: "Could not find the 'energie_finale_kwh' column of 'dpe_search_query' in the schema cache" }, QUERY_OPTIONAL_COLUMNS)).toBe(true);
    expect(isMissingColumnError({ code: '42703', message: 'column "ademe_conso_ef" of relation "dpe_candidate" does not exist' }, CANDIDATE_OPTIONAL_COLUMNS)).toBe(true);
    // Autre colonne manquante : vraie panne, pas de repli.
    expect(isMissingColumnError({ code: '42703', message: 'column "adresse" does not exist' }, CANDIDATE_OPTIONAL_COLUMNS)).toBe(false);
    // Autre erreur (contrainte, droits) : pas de repli.
    expect(isMissingColumnError({ code: '23502', message: 'null value in column "ademe_conso_ef"' }, CANDIDATE_OPTIONAL_COLUMNS)).toBe(false);
    expect(isMissingColumnError(null, QUERY_OPTIONAL_COLUMNS)).toBe(false);
  });

  test('stripColumns retire seulement les colonnes facultatives, sans toucher à l’original', () => {
    const row = { id: 1, energie_finale_kwh: 7415, notes: 'x' };
    expect(stripColumns(row, QUERY_OPTIONAL_COLUMNS)).toEqual({ id: 1, notes: 'x' });
    expect(row.energie_finale_kwh).toBe(7415);
  });
});

test('missingColumn : désigne la colonne facultative nommée par l’erreur (une à la fois)', () => {
  const err = (m: string) => ({ code: 'PGRST204', message: m });
  expect(missingColumn(err("Could not find the 'nb_niveaux' column of 'dpe_search_query' in the schema cache"), QUERY_OPTIONAL_COLUMNS)).toBe('nb_niveaux');
  expect(missingColumn(err("Could not find the 'energie_finale_kwh' column of 'dpe_search_query' in the schema cache"), QUERY_OPTIONAL_COLUMNS)).toBe('energie_finale_kwh');
  expect(missingColumn(err("Could not find the 'notes' column"), QUERY_OPTIONAL_COLUMNS)).toBeNull();
  expect(missingColumn({ code: '23505', message: 'nb_niveaux' }, QUERY_OPTIONAL_COLUMNS)).toBeNull();
});
