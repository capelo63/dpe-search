import { test, expect } from '@playwright/test';
import { searchDpe, normalizeAdemeLine, sanitizeAdemeAnnee, sanitizeAdemeDate, type RawAdemeLine } from '../lib/ademe';
import { normalizeBdnbLine } from '../lib/bdnb';

// Les colonnes Supabase date_* (date) et ademe_annee_construction (integer)
// rejettent toute valeur mal formée : une valeur ADEME invalide doit devenir
// null dès la normalisation, sinon POST /api/queries répond 500.

const base: RawAdemeLine = {
  numero_dpe: 'X1',
  code_insee_ban: '13204',
  etiquette_dpe: 'D',
  etiquette_ges: 'C',
  conso_5_usages_par_m2_ep: 148,
  emission_ges_5_usages_par_m2: 32,
};

test('annee_construction ADEME : entier conservé, décimal ou texte invalide -> null', () => {
  expect(sanitizeAdemeAnnee(1950)).toBe(1950);
  expect(sanitizeAdemeAnnee('1950')).toBe(1950);
  expect(sanitizeAdemeAnnee(1950.5)).toBeNull();
  expect(sanitizeAdemeAnnee('1950.5')).toBeNull();
  expect(sanitizeAdemeAnnee('avant 1948')).toBeNull();
  expect(sanitizeAdemeAnnee('')).toBeNull();
  expect(sanitizeAdemeAnnee(null)).toBeNull();
  expect(sanitizeAdemeAnnee(undefined)).toBeNull();
  expect(sanitizeAdemeAnnee(NaN)).toBeNull();
  expect(sanitizeAdemeAnnee(0)).toBeNull();
  expect(sanitizeAdemeAnnee(99999)).toBeNull();
});

test('normalizeAdemeLine : année décimale ou invalide -> null, sans exception', () => {
  expect(normalizeAdemeLine({ ...base, annee_construction: 1950 }).anneeConstruction).toBe(1950);
  expect(normalizeAdemeLine({ ...base, annee_construction: 1950.5 }).anneeConstruction).toBeNull();
  expect(normalizeAdemeLine({ ...base, annee_construction: 'inconnue' }).anneeConstruction).toBeNull();
  expect(normalizeAdemeLine(base).anneeConstruction).toBeNull();
});

test('dates ADEME : valides conservées (YYYY-MM-DD), invalides -> null', () => {
  expect(sanitizeAdemeDate('2026-05-19')).toBe('2026-05-19');
  expect(sanitizeAdemeDate('2026-05-19T10:00:00.000Z')).toBe('2026-05-19');
  for (const bad of ['', 'n/a', '19/05/2026', '2026-13-01', '2026-02-30', '2026-5-9', 20260519, null, undefined]) {
    expect(sanitizeAdemeDate(bad)).toBeNull();
  }
});

test('les trois dates invalides deviennent null sans erreur', () => {
  const m = normalizeAdemeLine({
    ...base,
    date_etablissement_dpe: 'pas une date',
    date_visite_diagnostiqueur: '2026-02-30',
    date_reception_dpe: '31/12/2026',
  });
  expect(m.dateEtablissementDpe).toBeNull();
  expect(m.dateVisiteDiagnostiqueur).toBeNull();
  expect(m.dateReceptionDpe).toBeNull();
  const ok = normalizeAdemeLine({ ...base, date_etablissement_dpe: '2026-05-19', date_visite_diagnostiqueur: '2026-05-18', date_reception_dpe: '2026-05-20' });
  expect([ok.dateEtablissementDpe, ok.dateVisiteDiagnostiqueur, ok.dateReceptionDpe]).toEqual(['2026-05-19', '2026-05-18', '2026-05-20']);
});

test('BDNB annee_construction décimale arrondie (colonne integer)', () => {
  const e = normalizeBdnbLine({ batiment_groupe_id: 'bg', libelle_adr_principale_ban: 'x', hauteur_mean: null, annee_construction: 1950.4, nb_log: 5, nb_log_rnc: null, nb_niveau: 3, surface_emprise_sol: null, classe_bilan_dpe: null });
  expect(e.anneeConstruction).toBe(1950);
});

test('requête ADEME : aucune clause sur l\'étage, quelle que soit la recherche', async () => {
  const realFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await searchDpe({ codesPostaux: [], chercherToutMarseille: true, consoEp: 172, emissionGes: 26, surfaceMin: 42, surfaceMax: 58 });
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(urls.length).toBeGreaterThan(0);
  for (const u of urls) {
    const qs = new URL(u).searchParams.get('qs') ?? '';
    expect(qs).toContain('conso_5_usages_par_m2_ep');
    expect(qs).not.toContain('numero_etage');
  }
});

test('requête ADEME : une seule requête en fenêtre de lecture [n − 0,5 ; n + 1,0[ (borne haute exclue), sans repli, même si elle ne renvoie rien', async () => {
  const realFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await searchDpe({ codesPostaux: [], chercherToutMarseille: true, consoEp: 172, emissionGes: 26 });
    expect(urls).toHaveLength(2); // la lecture directe et celle des consommations à recalculer, aucun repli conditionnel
    const qs = new URL(urls[0]).searchParams.get('qs') ?? '';
    expect(qs).toContain('conso_5_usages_par_m2_ep:[171.499 TO 173}');
    expect(qs).toContain('emission_ges_5_usages_par_m2:[25.499 TO 27}');
    expect(qs).not.toMatch(/conso_5_usages_par_m2_ep:172(\s|$)/); // plus d'égalité exacte
    urls.length = 0;
    await searchDpe({ codesPostaux: ['13004'], consoEp: 148 }); // GES absent : pas d'axe émission
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get('qs')).not.toContain('emission_ges');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- Portée du DPE : immeuble entier ou logement ---
test.describe('portée du DPE (immeuble / logement)', () => {
  test('type_batiment « immeuble » (toute casse) → immeuble ; surface de l’immeuble acceptée au-delà de 500 m²', () => {
    for (const t of ['immeuble', 'Immeuble', 'IMMEUBLE collectif']) {
      const m = normalizeAdemeLine({ ...base, type_batiment: t, surface_habitable_logement: undefined, surface_habitable_immeuble: 1800 });
      expect(m.portee, t).toBe('immeuble');
      expect(m.surfaceHabitable, t).toBe(1800);
    }
  });
  test('seule la surface de l’immeuble renseignée (sans type) → immeuble', () => {
    expect(normalizeAdemeLine({ ...base, surface_habitable_logement: undefined, surface_habitable_immeuble: 480 }).portee).toBe('immeuble');
  });
  test('appartement / maison, ou surface du logement présente → logement (même avec une surface d’immeuble en plus)', () => {
    expect(normalizeAdemeLine({ ...base, type_batiment: 'appartement', surface_habitable_logement: 63.1 }).portee).toBe('logement');
    expect(normalizeAdemeLine({ ...base, type_batiment: 'maison', surface_habitable_logement: 90 }).portee).toBe('logement');
    expect(normalizeAdemeLine({ ...base, surface_habitable_logement: 63.1, surface_habitable_immeuble: 10257 }).portee).toBe('logement');
    expect(normalizeAdemeLine({ ...base, surface_habitable_logement: 63.1, surface_habitable_immeuble: 10257 }).surfaceHabitable).toBe(63.1);
  });
  test('DPE d’immeuble portant aussi une surface de logement (29 lignes réelles) : la surface retenue est celle de l’immeuble', () => {
    const m = normalizeAdemeLine({ ...base, type_batiment: 'immeuble', surface_habitable_logement: 40, surface_habitable_immeuble: 900 });
    expect(m.portee).toBe('immeuble');
    expect(m.surfaceHabitable).toBe(900);
  });
  test('logement : une surface > 500 m² reste rejetée (aberration)', () => {
    expect(normalizeAdemeLine({ ...base, type_batiment: 'appartement', surface_habitable_logement: 900 }).surfaceHabitable).toBeNull();
  });
});

test('dates futures ou sentinelles (« 9999-12-31 », visites 2027+) ignorées ; aujourd’hui et passé conservés', () => {
  const today = new Date('2026-12-10T12:00:00Z');
  expect(sanitizeAdemeDate('9999-12-31', today)).toBeNull();
  expect(sanitizeAdemeDate('2027-01-01', today)).toBeNull();
  expect(sanitizeAdemeDate('2026-12-12', today)).toBeNull();
  expect(sanitizeAdemeDate('2026-12-10', today)).toBe('2026-12-10');
  expect(sanitizeAdemeDate('2026-12-11', today)).toBe('2026-12-11'); // un jour de marge (fuseau)
  expect(sanitizeAdemeDate('2021-07-01', today)).toBe('2021-07-01');
  const m = normalizeAdemeLine({ ...base, date_visite_diagnostiqueur: '9999-12-31', date_etablissement_dpe: '2026-05-19' });
  expect(m.dateVisiteDiagnostiqueur).toBeNull();
  expect(m.dateEtablissementDpe).toBe('2026-05-19');
});
