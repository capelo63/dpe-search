import { test, expect } from '@playwright/test';
import { cleanRechercheNext, criteriaQuery, criteriaToAnswers, MAX_CRITERIA_LENGTH, parseCriteria } from '../lib/resume-criteria';
import { sanitizeNextPath, withConnected } from '../lib/safe-redirect';

const TODAY = new Date('2026-12-09');
const A = { conso: '177', ges: '29', etage: '5', codesPostaux: ['13004'], chercherToutMarseille: false, surfaceApprox: '50,1', anneeConstruction: '1950', dateDpe: '2024-11-03' };
const P = (q: string) => new URLSearchParams(q);

test('aller-retour : les critères valides survivent à l’encodage', () => {
  const q = criteriaQuery(A, TODAY);
  expect(q).toBe('rc=177&rg=29&rs=50.1&re=5&ra=1950&rd=2024-11-03&rz=13004');
  const c = parseCriteria(P(q), TODAY)!;
  expect(c).toEqual({ conso: 177, ges: 29, surface: 50.1, etage: 5, annee: 1950, dateDpe: '2024-11-03', codesPostaux: ['13004'] });
  expect(criteriaToAnswers(c)).toMatchObject({ conso: '177', ges: '29', surfaceApprox: '50.1', etage: '5', codesPostaux: ['13004'] });
});

test('aucune donnée personnelle : seules les clés de la liste blanche sortent', () => {
  const q = criteriaQuery({ ...A, email: 'a@b.fr', notes: 'secret' } as never, TODAY);
  expect([...P(q).keys()].sort()).toEqual(['ra', 'rc', 'rd', 're', 'rg', 'rs', 'rz']);
  expect(q).not.toMatch(/@|secret/);
});

test('valeurs hors bornes ou mal formées : critère omis à l’encodage', () => {
  const q = criteriaQuery({ ...A, conso: '5000', surfaceApprox: '2', anneeConstruction: '3000', dateDpe: '2031-01-01', codesPostaux: ['7500'] }, TODAY);
  expect(q).toBe('rg=29&re=5');
});

test('Tout Marseille : rt=1, pas de codes postaux', () => {
  const q = criteriaQuery({ ...A, chercherToutMarseille: true }, TODAY);
  expect(P(q).get('rt')).toBe('1');
  expect(P(q).has('rz')).toBe(false);
  expect(parseCriteria(P(q), TODAY)?.toutMarseille).toBe(true);
});

test('paramètres falsifiés : rejet de l’ensemble (null)', () => {
  const bad = [
    'rc=9999&rg=29', // hors bornes
    'rc=-5&rg=29',
    'rc=abc&rg=29',
    'rc=177&rg=29&rz=1309', // code postal mal formé (5 chiffres exigés)
    'rc=177&rg=29&rz=13004,13004', // doublon
    'rc=177&rg=29&rz=' + Array.from({ length: 20 }, () => '13004').join(','),
    'rc=177&rc=178&rg=29', // paramètre en double
    'rc=177&rg=29&rd=2031-01-01',
    'rc=177&rg=29&rd=2024-13-40',
    'rc=177&rg=29&re=99',
    'rc=177&rg=29&ra=1200',
    'rc=177&rg=29&rt=oui',
    'rc=177&rg=29&rs=' + '9'.repeat(300), // taille excessive
    'rs=50&re=2', // aucune valeur de diagnostic
    'rc=177<script>',
  ];
  for (const q of bad) expect(parseCriteria(P(q), TODAY), q).toBeNull();
  expect(MAX_CRITERIA_LENGTH).toBeLessThan(300);
});

test('champs inconnus : ignorés (valides) puis supprimés du next nettoyé', () => {
  expect(parseCriteria(P('rc=177&rg=29&evil=1'), TODAY)).toMatchObject({ conso: 177, ges: 29 });
  expect(cleanRechercheNext('/recherche?rc=177&rg=29&evil=1&email=a@b.fr&connecte=1')).toBe('/recherche?rc=177&rg=29');
});

test('next nettoyé : critères invalides supprimés, queryId et step conservés', () => {
  expect(cleanRechercheNext('/recherche?rc=9999&rg=29&rz=13004')).toBe('/recherche');
  expect(cleanRechercheNext('/recherche?queryId=abc')).toBe('/recherche?queryId=abc');
  expect(cleanRechercheNext('/recherche?queryId=../../x&step=details')).toBe('/recherche?step=details');
  expect(cleanRechercheNext('/historique?x=1')).toBe('/historique?x=1');
});

test('sanitizeNextPath : adresse externe refusée, critères nettoyés, retour de connexion ajouté après', () => {
  expect(sanitizeNextPath('//evil.com/recherche?rc=177')).toBe('/recherche');
  expect(sanitizeNextPath('https://evil.com')).toBe('/recherche');
  expect(sanitizeNextPath('/\\evil.com')).toBe('/recherche');
  expect(sanitizeNextPath('/recherche?rc=177&rg=29&x=<b>')).toBe('/recherche?rc=177&rg=29');
  expect(withConnected(sanitizeNextPath('/recherche?rc=177&rg=29'))).toBe('/recherche?rc=177&rg=29&connecte=1');
});

// --- Énergie finale (rf) : entier 200–100 000, mêmes bornes partout (lien de reprise, brouillon, API, OCR) ---
import { readAndClearRechercheDraft } from '../lib/recherche-draft';
import { isEnergieFinaleValide, normalizeEnergieFinale } from '../lib/energie-finale';

test('rf : aller-retour d\'un entier valide, clé ajoutée à la liste blanche', () => {
  const q = criteriaQuery({ ...A, energieFinaleKwh: '7415' }, TODAY);
  expect(P(q).get('rf')).toBe('7415');
  expect(parseCriteria(P(q), TODAY)?.energieFinale).toBe(7415);
  expect(criteriaToAnswers(parseCriteria(P(q), TODAY)!).energieFinaleKwh).toBe('7415');
  expect(criteriaQuery({ ...A, energieFinaleKwh: '7 415' }, TODAY)).toContain('rf=7415'); // espaces tolérés
  expect(P(criteriaQuery(A, TODAY)).has('rf')).toBe(false); // absent : pas de clé
});

test('rf : décimales ARRONDIES à la saisie (« 7415,4 » → 7415) ; hors bornes ou non numérique → omis à l\'encodage', () => {
  for (const [saisie, rf] of [['7415,4', '7415'], ['7415.6', '7416'], ['7 415,49', '7415'], ['199,6', '200']]) {
    expect(P(criteriaQuery({ ...A, energieFinaleKwh: saisie }, TODAY)).get('rf'), saisie).toBe(rf);
  }
  for (const v of ['199', '100001', '199,4', 'abc', '7e3', '-300', '0', '', '7415,4,2']) {
    expect(P(criteriaQuery({ ...A, energieFinaleKwh: v }, TODAY)).has('rf'), v).toBe(false);
  }
  for (const v of ['200', '100000']) expect(P(criteriaQuery({ ...A, energieFinaleKwh: v }, TODAY)).get('rf'), v).toBe(v);
});

test('rf falsifié dans l\'URL : rejet de l\'ensemble (null)', () => {
  for (const v of ['199', '100001', '7415.4', '7415,4', 'abc', '7e3', '-300', '0', '', '07415x', '1000000']) { // le lien est STRICT : l'application n'y écrit qu'un entier
    expect(parseCriteria(P(`rc=177&rg=29&rf=${v}`), TODAY), v).toBeNull();
  }
  expect(parseCriteria(P('rc=177&rg=29&rf=200'), TODAY)?.energieFinale).toBe(200);
  expect(parseCriteria(P('rc=177&rg=29&rf=7415&rf=7416'), TODAY)).toBeNull(); // doublon
});

test('même définition partout : isEnergieFinaleValide', () => {
  expect([199, 200, 7415, 100000, 100001, 7415.4, NaN, '7415', null].map(isEnergieFinaleValide)).toEqual([false, true, true, true, false, false, false, false, false]);
  expect(['7415,4', '7415.6', ' 7 415 ', 7415.4, 199.4, 199.6, 100000.4, '100001', 'abc', '7e3', '-300', '', null].map(normalizeEnergieFinale)).toEqual([7415, 7416, 7415, 7415, undefined, 200, 100000, undefined, undefined, undefined, undefined, undefined, undefined]);
});

test('brouillon sessionStorage : énergie finale hors bornes écartée à la lecture (JSON non contrôlé)', () => {
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } };
  const put = (parsed: Record<string, unknown>, answers?: Record<string, unknown>) =>
    store.set('ouestcebien:recherche-draft', JSON.stringify({ raw: '', parsed, ...(answers ? { resume: { answers } } : {}) }));
  try {
    for (const bad of [199, 100001, '7415', -5]) {
      put({ conso: 148, energieFinaleKwh: bad }, { energieFinaleKwh: String(bad) });
      const d = readAndClearRechercheDraft()!;
      expect(d.parsed.energieFinaleKwh, String(bad)).toBeUndefined();
      expect(d.parsed.conso).toBe(148);
      expect(d.resume!.answers.energieFinaleKwh, String(bad)).toBe(bad === '7415' ? '7415' : '');
    }
    // Décimale du brouillon : arrondie, pas écartée.
    put({ conso: 148, energieFinaleKwh: 7415.4 }, { energieFinaleKwh: '7415,4' });
    const arr = readAndClearRechercheDraft()!;
    expect(arr.parsed.energieFinaleKwh).toBe(7415);
    expect(arr.resume!.answers.energieFinaleKwh).toBe('7415');
    put({ conso: 148, energieFinaleKwh: 7415 }, { energieFinaleKwh: '7415' });
    const ok = readAndClearRechercheDraft()!;
    expect(ok.parsed.energieFinaleKwh).toBe(7415);
    expect(ok.resume!.answers.energieFinaleKwh).toBe('7415');
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test('rn : nombre de niveaux — aller-retour, bornes 1..60, falsification rejetée', () => {
  const q = criteriaQuery({ ...A, nbNiveaux: '6' }, TODAY);
  expect(P(q).get('rn')).toBe('6');
  const c = parseCriteria(P(q), TODAY)!;
  expect(c.nbNiveaux).toBe(6);
  expect(criteriaToAnswers(c).nbNiveaux).toBe('6');
  expect(P(criteriaQuery(A, TODAY)).has('rn')).toBe(false);
  for (const v of ['0', '61', 'abc', '5.5', '-2', '']) expect(P(criteriaQuery({ ...A, nbNiveaux: v }, TODAY)).has('rn'), v).toBe(false);
  for (const v of ['0', '61', 'x', '5.5', '100']) expect(parseCriteria(P(`rc=177&rn=${v}`), TODAY), v).toBeNull();
  expect(cleanRechercheNext('/recherche?rc=177&rn=6&evil=1')).toBe('/recherche?rc=177&rn=6');
});

test('recherche élargie depuis « maison » : l’origine survit à la reprise après connexion', () => {
  const q = criteriaQuery({ conso: '311', ges: '13', etage: '2', codesPostaux: ['13004'], chercherToutMarseille: false, typeBien: 'elargi-maison', surfaceApprox: '88', anneeConstruction: '', dateDpe: '' });
  const c = parseCriteria(new URLSearchParams(q));
  expect(c?.typeBien).toBe('elargi-maison');
  expect(c?.etage).toBeUndefined();
});

test('tolérance et nombre de logements : repris quand ils comptent, refusés s’ils sont incohérents', () => {
  const q = criteriaQuery({ ...A, surfaceTolerancePct: '5', nbLotsMin: '10', nbLotsMax: '15' }, TODAY);
  expect([P(q).get('rp'), P(q).get('rl'), P(q).get('rh')]).toEqual(['5', '10', '15']);
  expect(criteriaToAnswers(parseCriteria(P(q), TODAY)!)).toMatchObject({ surfaceTolerancePct: '5', nbLotsMin: '10', nbLotsMax: '15' });
  // Tolérance par défaut, ou sans surface : rien à porter. Maison : pas de logements.
  expect(criteriaQuery({ ...A, surfaceTolerancePct: '15' }, TODAY)).not.toContain('rp=');
  expect(criteriaQuery({ ...A, surfaceApprox: '', surfaceTolerancePct: '5' }, TODAY)).not.toContain('rp=');
  expect(criteriaQuery({ ...A, typeBien: 'maison', nbLotsMin: '10' }, TODAY)).not.toContain('rl=');
  expect(criteriaQuery({ ...A, nbLotsMin: '20', nbLotsMax: '10' }, TODAY)).not.toMatch(/r[lh]=/);
  for (const mauvais of ['rc=177&rp=101', 'rc=177&rl=-1', 'rc=177&rh=1.5', 'rc=177&rl=20&rh=10']) expect(parseCriteria(P(mauvais), TODAY), mauvais).toBeNull();
});
