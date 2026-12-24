import { test, expect } from '@playwright/test';
import { erreursSaisie, messageAffichable } from '../lib/erreurs-saisie';
import { newSearchQuerySchema } from '../types/dpe';
import { COPY } from '../lib/copy';

// Aucun message en anglais ne doit atteindre l'écran. Données synthétiques.

const base = { consoEp: 100, emissionGes: 1, codesPostaux: ['13004'] };
const message = (o: Record<string, unknown>) => newSearchQuerySchema.safeParse({ ...base, ...o }, { errorMap: erreursSaisie }).error?.issues[0].message;
const E = COPY.saisie;

test('valeurs refusées sans message dans le schéma : message en français', () => {
  const long = '1'.repeat(101);
  for (const champ of ['consoEp', 'emissionGes', 'etage', 'surfaceApprox', 'nbLotsMin', 'anneeConstruction', 'nbNiveaux']) expect(message({ [champ]: long }), champ).toBe(E.nombreTropLong);
  expect(message({ consoEp: 'abc' })).toBe(E.nombre); // texte sans chiffre : vidé par le nettoyage
  expect(message({ consoEp: undefined })).toBe(E.nombre);
  expect(message({ consoEp: -1 })).toBe(E.minimum(0, false));
  expect(message({ surfaceApprox: 0 })).toBe(E.minimum(0, true));
  expect(message({ surfaceTolerancePct: 150 })).toBe(E.maximum(100));
  expect(message({ etage: 1.5 })).toBe(E.entier);
  expect(message({ listingUrl: 'pas un lien' })).toBe(E.lien);
  expect(message({ dateDpe: '12/03/2024' })).toBe('Date au format AAAA-MM-JJ');
  expect(message({ typeBien: 'chateau' })).toBe(E.defaut);
  // Les messages écrits dans le schéma restent.
  expect(message({ nbNiveaux: 61 })).toBe('Niveaux : 60 maximum');
});

test('erreur d’appel : réseau coupé ou réponse illisible donnent un message en français', () => {
  expect(messageAffichable(new TypeError('Failed to fetch'))).toBe(COPY.reseau);
  expect(messageAffichable(new SyntaxError('Unexpected token < in JSON'))).toBe(COPY.reseau);
  expect(messageAffichable(new Error('Recherche introuvable'))).toBe('Recherche introuvable');
});
